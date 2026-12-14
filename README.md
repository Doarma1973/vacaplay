# VacaPlay

PWA de reproducción multimedia para listas M3U que el usuario tenga derecho a utilizar.

## Desarrollo
- Node.js 20+
- `npm install`
- `npm run dev`
- `npm run build`

## Alcance inicial
Interfaz responsive, importación local M3U, filtro heurístico de canales españoles, favoritos y reproducción HLS mediante hls.js cuando el proveedor permite CORS y reproducción web.

VacaPlay no incluye listas, señales ni credenciales. El usuario debe importar fuentes autorizadas. La integración con Telegram y la guía EPG quedan para fases posteriores y requerirán permisos y fuentes legítimas.

## Despliegue
Compatible con Vercel usando el preset Vite y comando de build `npm run build`, directorio de salida `dist`.