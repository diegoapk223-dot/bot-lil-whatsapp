# Bot .lil para WhatsApp

Bot para grupos: un miembro envía un video y después escribe `.lil`; el bot crea un sticker animado y, si el video tiene sonido, envía el audio por separado.

**Importante:** WhatsApp no admite audio dentro de un sticker. Por eso se envían dos mensajes: sticker animado + audio separado.

## Reglas
- Solo responde en grupos.
- Video máximo: 7 segundos.
- El comando debe enviarlo la misma persona que envió el video, dentro de los 90 segundos siguientes.
- Tamaño máximo: 20 MB.
- El sticker se comprime intentando respetar el límite de 500 KB.
- Si el video tiene audio, se extrae y se envía por separado.

## Requisitos
- Node.js 20 o superior.
- Una computadora que permanezca encendida mientras uses el bot.
- WhatsApp en el teléfono para vincular el dispositivo.

## Instalar en Windows
1. Instala Node.js LTS desde https://nodejs.org/.
2. En GitHub abre **Code > Download ZIP** y extrae el ZIP.
3. Abre la carpeta extraída. En la barra de dirección del Explorador escribe `cmd` y pulsa Enter.
4. En la terminal ejecuta:
   ```bash
   npm install
   npm start
   ```
5. Aparecerá un QR en la terminal. En WhatsApp abre **Dispositivos vinculados > Vincular dispositivo** y escanéalo.
6. Cuando aparezca `Bot .lil conectado a WhatsApp`, estará conectado. Mantén abierta la terminal y encendida la computadora.

## Uso
1. Envía un video de máximo 7 segundos al grupo.
2. En otro mensaje, escribe `.lil`.
3. El bot envía el sticker animado y, si hay sonido, el audio original por separado.

## Seguridad
- No subas ni compartas la carpeta `auth_info_baileys/`: contiene la sesión privada. Está excluida por `.gitignore`.
- No compartas el QR ni los archivos de sesión.
- Esta automatización usa Baileys, una biblioteca no oficial que se conecta como dispositivo vinculado de WhatsApp. Puede desconectarse y su uso está sujeto a las condiciones de WhatsApp.
- La sesión queda guardada localmente en la computadora. No borres `auth_info_baileys/` si quieres conservar el vínculo.

## Alojamiento
GitHub guarda el código, pero no ejecuta el bot. Para usarlo 24/7 necesitarás un servidor con almacenamiento persistente para `auth_info_baileys/`. Un servicio gratuito que borra archivos o se duerme no es adecuado para guardar la sesión.
