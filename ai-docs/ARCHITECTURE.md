# Arquitectura implementada

## Alcance

Este documento describe la arquitectura que se observa en el código actual. No representa una arquitectura objetivo ni afirma que los flujos hayan sido verificados en ejecución.

## Componentes y responsabilidades

### Stremio Preloader

Aplicación Node.js con Express. Sirve el manifiesto y los streams del addon, expone endpoints de gestión de torrents y atiende solicitudes de playback. También administra el registro JSON y el proceso de limpieza.

### Torrentio

Proveedor externo consultado desde `src/controllers/stremio.controller.js` para obtener streams de películas o series. La URL base se configura con `TORRENTIO_URL`, con un valor predeterminado en `src/config.js`.

### qBittorrent

Motor de descargas y API de estado para torrents que todavía no tienen un registro READY. El cliente está en `src/qbit.js`; usa la Web API bajo `/api/v2`, mantiene una cookie de sesión en memoria y vuelve a autenticar ante respuestas HTTP 401 o 403.

### Filesystem

Los torrents y los datos de la aplicación se guardan en rutas configurables. La aplicación y qBittorrent reciben un volumen compartido para los archivos descargados. La metadata persistente se escribe bajo `DATA_DIR`.

### Registro persistente

`src/download-registry.js` mantiene `managed-torrents.json`. Crea el directorio y el archivo si faltan, conserva una copia en memoria si el contenido JSON no se puede parsear, y serializa escrituras con una cola y reemplazo de archivo temporal.

### Registro de playback

`src/playback-registry.js` usa un `Map` en memoria para contar reproducciones activas por hash. No persiste entre reinicios.

## Módulos principales

| Módulo | Responsabilidad observada |
|---|---|
| `src/index.js` | Crea Express, habilita CORS y JSON, monta rutas, expone un endpoint de estado de qBittorrent y arranca cleanup al iniciar el servidor. |
| `src/config.js` | Carga dotenv, valida `HOST_IP` y construye configuración de puertos, qBittorrent, Torrentio, directorios y expiración. |
| `src/controllers/stremio.controller.js` | Implementa manifiesto, consulta a Torrentio, clasificación de estados, preparación de descarga, inventario READY y playback local con Range. |
| `src/controllers/torrents.controller.js` | Lista y busca torrents en qBittorrent y recibe magnets para agregar. |
| `src/qbit.js` | Encapsula autenticación y solicitudes a la Web API de qBittorrent. |
| `src/download-registry.js` | Lee, actualiza y elimina registros JSON con estados y metadata. |
| `src/playback-registry.js` | Registra playback activo en memoria. |
| `src/cleanup.js` | Busca registros READY vencidos y elimina contenido y registro, omitiendo playback activo. |
| `src/services/stream-sorter.js` | Ordena streams por etiqueta de estado, preferencia de idioma y orden original. |
| `src/routes/stremio.routes.js` | Define rutas del manifiesto, streams, HEAD de playback y playback GET. |
| `src/routes/torrents.routes.js` | Define endpoints para listar, consultar y agregar torrents. |

Los flujos principales de Stremio (consulta, estado, descarga, READY y playback) están concentrados en un único controlador grande, `stremio.controller.js`.

## Flujos observados

### Consulta de streams

1. Stremio llama a `/stremio/stream/:type/:id.json`.
2. La aplicación consulta Torrentio.
3. Lee el registro persistente y determina si necesita consultar la lista de torrents de qBittorrent. Cuando los streams válidos ya tienen registro `ready`, no solicita esa lista.
4. Para streams no READY, compara el infohash con los identificadores reportados por qBittorrent y deriva un estado visible.
5. Ordena los streams y devuelve el resultado.

### Solicitud de precarga

1. Stremio solicita la URL de playback creada para un stream.
2. La aplicación decodifica la información del stream y consulta el registro local.
3. Si no existe una entrada READY o ERROR, consulta qBittorrent para ese hash.
4. Si el torrent no existe, construye un magnet usando infohash y trackers, y lo envía a qBittorrent. Si está pausado o detenido, intenta reanudarlo.
5. Registra los estados de procesamiento. El código usa un lock en memoria por hash para reutilizar operaciones de descarga concurrentes.

### Transición a READY

1. La completitud requiere que qBittorrent reporte `progress >= 1` y `amount_left === 0`.
2. La aplicación resuelve el path del contenido y valida que esté dentro del directorio de descargas configurado.
3. Obtiene de qBittorrent el inventario de archivos y construye rutas relativas, índices y tipos inferidos por extensión.
4. Persiste `torrentName`, `files` y timestamps en `managed-torrents.json`.
5. El código evita consultar qBittorrent desde la rama de streams READY y desde el playback de una entrada READY.

### Playback READY

1. El endpoint `/stremio/play` decodifica el hash y el índice opcional del archivo.
2. Registra playback activo y actualiza `lastAccessAt` cuando existe una entrada.
3. Para estado READY, selecciona el video mediante el índice original del inventario (o el único video si no se recibió índice).
4. Construye y valida la ruta dentro del directorio de descargas, comprueba que sea un archivo y lo sirve desde filesystem.
5. No consulta qBittorrent en esta rama. Las solicitudes Range parciales se responden con `206`; los rangos inválidos con `416`.
6. Si la ruta o el archivo no están disponibles, responde con error HTTP y el código intenta actualizar el estado del registro a `error`.

### Consulta HEAD de playback

El router registra `HEAD /play` explícitamente antes de `GET /play`. Ambas rutas utilizan el controlador de playback. Para una entrada READY, `serveLocalFile()` obtiene `fs.stat()`, configura los encabezados y termina la respuesta HEAD sin crear `fs.createReadStream()`.

La respuesta HEAD de un archivo READY incluye `Content-Length`, `Content-Type`, `Accept-Ranges` y `Cache-Control`, pero no el contenido del video. El tamaño se obtiene de `stats.size`; no se lee el archivo para calcularlo. Esta rama no consulta qBittorrent. Como HEAD comparte el controlador `play`, también lee el registro y actualiza `lastAccessAt` cuando existe una entrada.

Si HEAD llega cuando el registro no está READY, continúa por el controlador `play` existente. Según el estado de qBittorrent, ese flujo puede consultar el torrent, construir READY si acaba de completarse, o iniciar/reanudar una descarga y responder `202`. La rama READY sí termina en el handler de metadata sin abrir el archivo.

Si el torrent aún no está READY, playback consulta qBittorrent. Si descubre que ya completó, intenta construir primero el registro READY y luego sirve el archivo local.

### Cleanup

Cleanup comienza al iniciar el servidor, hace una pasada inicial y luego se ejecuta cada 15 minutos. Inspecciona el registro JSON y considera únicamente entradas READY. Calcula actividad con `completedAt` y `lastAccessAt`, omite contenido vencido si hay playback activo, vuelve a leer la entrada y comprueba otra vez la actividad y el playback antes de borrar. Elimina el directorio de contenido o los archivos inventariados para contenido en la raíz, y luego elimina la entrada del registro. No consulta qBittorrent.

## HTTP expuesto

### Addon Stremio (`/stremio`)

- `GET /manifest.json`: manifiesto del addon.
- `GET /stream/:type/:id.json`: streams para películas o series.
- `HEAD /play?data=...`: consulta de metadata; para READY devuelve encabezados sin transmitir el archivo.
- `GET /play?data=...`: solicitud de precarga o playback local según el estado. READY sirve el archivo del filesystem y admite rangos HTTP.

### Gestión de torrents (`/torrents`)

- `GET /`: lista torrents de qBittorrent.
- `GET /:hash`: busca un torrent por hash.
- `POST /`: recibe `{ "magnet": "..." }` y solicita agregarlo.

### Salud de qBittorrent

- `GET /qbittorrent`: obtiene versión de la aplicación qBittorrent y responde con estado de servicio.

## Despliegue y configuración observados

`Dockerfile` usa `node:20-alpine`, instala dependencias de producción y ejecuta `npm start`. Hay Compose separados para DEV y PROD. Ambos definen qBittorrent con la imagen `lscr.io/linuxserver/qbittorrent:latest` y montan directorios compartidos; PROD además configura DNS explícito. La aplicación escucha por defecto en el puerto 7000 y qBittorrent WebUI se configura en 7001.

Las variables se cargan mediante dotenv para la aplicación y Compose recibe rutas de host mediante interpolación. Hay observaciones de nombres de variables y puertos pendientes consignadas en `ai-docs/CURRENT-STATUS.md`; este documento no propone resolverlas.

## Comportamiento de playback y tiempos

- `fs.stat()` obtiene metadata del archivo, incluido su tamaño, sin leer el contenido del video.
- GET sin `Range` sirve el archivo mediante `fs.createReadStream()`; GET con un rango admitido transmite el tramo solicitado.
- HEAD para READY devuelve metadata y termina sin iniciar la lectura secuencial del archivo.
- El log `Serving READY local file` se escribe antes de transmitir el archivo. Por sí solo, no confirma cuándo se envió el primer byte ni cuándo terminó la respuesta.
- La captura de Opera GX que motivó el manejo HEAD mostraba una solicitud `HEAD 200`, `Content-Length: 11769149704` y una espera cercana a 7,8 minutos. La corrección ya está en el código; su efecto todavía no se ha observado en una captura posterior.

