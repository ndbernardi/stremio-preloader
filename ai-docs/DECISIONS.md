# Decisiones técnicas reflejadas en el proyecto

Este documento registra decisiones ya establecidas por las instrucciones del proyecto o claramente reflejadas en el código. No convierte las discrepancias pendientes en decisiones ni establece cambios futuros.

## Decisiones establecidas por las instrucciones del proyecto

### No utilizar una base de datos externa

El registro administrado se persiste en `managed-torrents.json`. Esto sigue la directriz del proyecto de mantener persistencia local sin una base de datos externa.

### qBittorrent como fuente de estado durante la descarga

El código consulta qBittorrent para conocer torrents en proceso, obtener progreso y estado y detectar completitud. La completitud se basa en `progress >= 1` y `amount_left === 0`.

### READY debe conservar metadata suficiente para operar localmente

Al completar un torrent, el código obtiene su inventario desde qBittorrent y persiste `torrentName`, lista plana de archivos, índice, ruta relativa, tipo y timestamps. No persiste tamaños de archivos en la estructura READY que construye.

### El playback READY debe ser local e independiente de qBittorrent

Las ramas de streams y playback reconocen las entradas READY y evitan consultar qBittorrent para ellas. El playback selecciona un archivo del inventario persistido y lo sirve desde filesystem.

### Las rutas de contenido deben permanecer bajo el directorio configurado

El código valida rutas mediante `path.resolve()` y `path.relative()` al construir paths de contenido READY y al eliminar archivos durante cleanup.

### Las reproducciones activas deben protegerse del cleanup

El registro de playback en memoria cuenta reproducciones por hash. Cleanup consulta ese registro y omite el contenido que se encuentra en reproducción.

### Cleanup periódico con expiración configurable

El código ejecuta cleanup al iniciar y luego cada 15 minutos. `CLEANUP_HOURS` define la expiración y el valor predeterminado del código es 72 horas.

### Configuración separada para DEV y PROD

El proyecto contiene `docker-compose.dev.yml`, `docker-compose.prod.yml`, `.env.dev` y `.env.prod`. Los archivos de entorno están excluidos del control de versiones mediante la regla `.env.*` de `.gitignore` (con excepción de `.env.example`).

## Decisiones de implementación observables

Estas decisiones describen mecanismos concretos del código; no necesariamente constituyen acuerdos de producto independientes:

- El registro persistente se almacena como JSON, se lee bajo demanda y serializa escrituras con una cola en memoria.
- Las escrituras del registro se realizan primero a un archivo temporal y luego se renombran al destino.
- El registro de playback y los locks de descargas concurrentes se mantienen en memoria.
- La clasificación de archivos READY se infiere por extensión y produce los tipos `video`, `subtitle` u `other`.
- La URL de playback del addon transporta los datos del stream en JSON codificado como Base64 URL-safe.
- El proxy anuncia soporte de rangos HTTP y tiene un handler para solicitudes de rango de bytes.
- `HEAD /play` tiene una ruta explícita. Para contenido READY devuelve metadata HTTP obtenida del registro y `fs.stat()`, sin abrir el stream de lectura del video. Este es un comportamiento reflejado en el código, no una decisión adicional de producto.
- qBittorrent se integra mediante su Web API `/api/v2` usando Axios.

## Observaciones que no son decisiones

Los siguientes puntos son diferencias o aspectos no verificados y se mantienen abiertos:

- El puerto torrenting configurado en Compose es 61205, mientras `AGENTS.md` especifica 7002.
- PROD referencia `TORRENTS_HOST_PATH`, mientras `.env.prod` declara `INCOMPLETE_HOST_PATH` y `COMPLETED_HOST_PATH`.
- La invocación documentada en README no especifica explícitamente qué archivo de entorno debe usarse para la interpolación de Compose.
- El endpoint de streams etiqueta como READY las entradas READY sin comprobar allí la disponibilidad física de los archivos.
- Ante un archivo READY ausente o una ruta READY inválida, playback intenta persistir estado `error`; queda pendiente acordar si ese comportamiento representa el manejo deseado del registro inválido.
- La implementación estática de HTTP Range no fue verificada mediante solicitudes HTTP en este relevamiento.

Estas observaciones no prescriben correcciones ni fijan una decisión sobre cómo resolverlas.

