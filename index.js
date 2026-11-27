import makeWASocket, { DisconnectReason, useMultiFileAuthState, downloadMediaMessage, Browsers } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
const ffprobePath = ffprobe.path;
import { spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const execFile = promisify((file, args, options, callback) => {
  const child = spawn(file, args, { ...options, windowsHide: true });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', chunk => { stdout += chunk; });
  child.stderr?.on('data', chunk => { stderr += chunk; });
  child.on('error', callback);
  child.on('close', code => code === 0
    ? callback(null, { stdout, stderr })
    : callback(new Error(stderr || (file + ' terminó con código ' + code))));
});

const MAX_SECONDS = 7;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const VIDEO_TTL_MS = 90_000;
const MAX_STICKER_BYTES = 500 * 1024;
const recentVideos = new Map();
const processing = new Set();
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

function unwrap(message) {
  let content = message?.message;
  while (content) {
    const wrapper = content.ephemeralMessage?.message
      || content.viewOnceMessage?.message
      || content.viewOnceMessageV2?.message
      || content.documentWithCaptionMessage?.message;
    if (!wrapper) break;
    content = wrapper;
  }
  return content || {};
}

function messageText(content) {
  return (content.conversation || content.extendedTextMessage?.text
    || content.imageMessage?.caption || content.videoMessage?.caption
    || content.documentMessage?.caption || '').trim();
}

function run(file, args) {
  return execFile(file, args, { maxBuffer: 10 * 1024 * 1024 });
}

async function getDuration(file) {
  const result = await run(ffprobePath, ['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',file]);
  const duration = Number.parseFloat(result.stdout.trim());
  if (!Number.isFinite(duration)) throw new Error('No pude leer la duración del video.');
  return duration;
}

async function hasAudio(file) {
  try {
    const result = await run(ffprobePath, ['-v','error','-select_streams','a:0','-show_entries','stream=codec_type','-of','csv=p=0',file]);
    return result.stdout.trim().length > 0;
  } catch { return false; }
}

async function makeSticker(input, output) {
  const attempts = [{fps:12,quality:55},{fps:10,quality:65},{fps:8,quality:75}];
  for (const attempt of attempts) {
    await fs.rm(output, {force:true});
    await run(ffmpegPath, [
      '-y','-i',input,'-t',String(MAX_SECONDS),'-an',
      '-vf','fps='+attempt.fps+',scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=yuva420p',
      '-c:v','libwebp','-lossless','0','-q:v',String(attempt.quality),
      '-compression_level','6','-loop','0','-preset','default','-vsync','0','-f','webp',output
    ]);
    const stat = await fs.stat(output);
    if (stat.size <= MAX_STICKER_BYTES) return;
  }
  throw new Error('El sticker quedó demasiado pesado. Prueba con otro video más sencillo.');
}

async function makeAudio(input, output) {
  await run(ffmpegPath, ['-y','-i',input,'-t',String(MAX_SECONDS),'-vn','-map','0:a:0','-ac','1','-b:a','96k',output]);
}

async function processLil(sock, message, videoMessage) {
  const chatId = message.key.remoteJid;
  const senderId = message.key.participant || chatId;
  const jobKey = chatId + ':' + senderId;
  if (processing.has(jobKey)) return;
  processing.add(jobKey);
  let workDir;

  try {
    const videoContent = unwrap(videoMessage);
    const fileLength = Number(videoContent.videoMessage?.fileLength || 0);
    if (fileLength > MAX_VIDEO_BYTES) {
      await sock.sendMessage(chatId, {text:'⚠️ Ese video pesa más de 20 MB. Envía uno más ligero.'}, {quoted:message});
      return;
    }

    await sock.sendMessage(chatId, {text:'🎬 ¡Voy a crear tu sticker! Dame unos segundos...'}, {quoted:message});
    const mediaBuffer = await downloadMediaMessage(videoMessage, 'buffer', {}, {logger, reuploadRequest:sock.updateMediaMessage});
    if (!mediaBuffer?.length) throw new Error('No pude descargar el video.');
    if (mediaBuffer.length > MAX_VIDEO_BYTES) {
      await sock.sendMessage(chatId, {text:'⚠️ El video supera el límite de 20 MB.'}, {quoted:message});
      return;
    }

    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lil-'));
    const inputPath = path.join(workDir, 'video-input');
    const stickerPath = path.join(workDir, 'sticker.webp');
    const audioPath = path.join(workDir, 'audio.mp3');
    await fs.writeFile(inputPath, mediaBuffer);

    const duration = await getDuration(inputPath);
    if (duration > MAX_SECONDS + 0.15) {
      await sock.sendMessage(chatId, {text:'⏱️ Tu video dura ' + duration.toFixed(1) + ' segundos. El máximo para .lil es de 7 segundos. Envía uno más corto.'}, {quoted:message});
      return;
    }

    await makeSticker(inputPath, stickerPath);
    await sock.sendMessage(chatId, {sticker:await fs.readFile(stickerPath)}, {quoted:message});

    if (await hasAudio(inputPath)) {
      try {
        await makeAudio(inputPath, audioPath);
        const audioBuffer = await fs.readFile(audioPath);
        if (audioBuffer.length) {
          await sock.sendMessage(chatId, {audio:audioBuffer,mimetype:'audio/mpeg',ptt:false}, {quoted:message});
        }
      } catch (error) {
        logger.warn({err:error}, 'No se pudo extraer el audio');
        await sock.sendMessage(chatId, {text:'🔇 El sticker quedó listo, pero no pude extraer el audio.'}, {quoted:message});
      }
    } else {
      await sock.sendMessage(chatId, {text:'ℹ️ El video no tenía sonido; por eso solo envié el sticker.'}, {quoted:message});
    }
  } catch (error) {
    logger.error({err:error}, 'Error al crear sticker');
    await sock.sendMessage(chatId, {text:'❌ No pude crear el sticker. Intenta con otro video de máximo 7 segundos.'}, {quoted:message}).catch(() => {});
  } finally {
    processing.delete(jobKey);
    if (workDir) await fs.rm(workDir, {recursive:true,force:true}).catch(() => {});
  }
}

async function startBot() {
  const auth = await useMultiFileAuthState('./auth_info_baileys');
  const sock = makeWASocket({
    auth:auth.state, logger, browser:Browsers.macOS('Desktop'),
    printQRInTerminal:false, markOnlineOnConnect:false, syncFullHistory:false
  });
  sock.ev.on('creds.update', auth.saveCreds);
  sock.ev.on('connection.update', ({connection,lastDisconnect,qr}) => {
    if (qr) {
      console.log('\\nEscanea este QR desde WhatsApp > Dispositivos vinculados > Vincular dispositivo:\\n');
      qrcode.generate(qr, {small:true});
    }
    if (connection === 'open') console.log('✅ Bot .lil conectado a WhatsApp.');
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const reconnect = code !== DisconnectReason.loggedOut;
      console.log('Conexión cerrada.', reconnect ? 'Intentando reconectar...' : 'Sesión cerrada. Vuelve a vincular.');
      if (reconnect) startBot().catch(error => logger.error(error));
    }
  });

  sock.ev.on('messages.upsert', async ({messages,type}) => {
    if (type !== 'notify') return;
    for (const message of messages) {
      if (!message?.message || message.key.fromMe) continue;
      const chatId = message.key.remoteJid;
      if (!chatId?.endsWith('@g.us')) continue;
      const content = unwrap(message);
      const senderId = message.key.participant || chatId;
      const cacheKey = chatId + ':' + senderId;
      const video = content.videoMessage;
      const text = messageText(content).toLowerCase();

      if (video) {
        recentVideos.set(cacheKey, {message,createdAt:Date.now()});
        if (text === '.lil' || text.startsWith('.lil ')) {
          await processLil(sock, message, message);
          recentVideos.delete(cacheKey);
        } else {
          await sock.sendMessage(chatId, {text:'📹 Video recibido. Para convertirlo en sticker con audio, escribe .lil en el siguiente mensaje (tienes 90 segundos).'}, {quoted:message});
        }
        continue;
      }

      if (text === '.lil' || text.startsWith('.lil ')) {
        const saved = recentVideos.get(cacheKey);
        if (!saved || Date.now() - saved.createdAt > VIDEO_TTL_MS) {
          recentVideos.delete(cacheKey);
          await sock.sendMessage(chatId, {text:'📹 Primero envía un video y después escribe .lil. Tienes 90 segundos para usar el comando.'}, {quoted:message});
          continue;
        }
        recentVideos.delete(cacheKey);
        await processLil(sock, message, saved.message);
      }
    }
  });
}

setInterval(() => {
  const now = Date.now();
  for (const [key,value] of recentVideos) if (now - value.createdAt > VIDEO_TTL_MS) recentVideos.delete(key);
}, 30000).unref();

startBot().catch(error => {
  logger.error({err:error}, 'No se pudo iniciar el bot');
  process.exit(1);
});
