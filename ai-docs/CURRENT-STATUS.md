# Estado actual del proyecto

**Fecha del estado de referencia:** 2026-12-14  
**Base:** inspección estática del código y la configuración presentes en el repositorio. No se ejecutaron pruebas ni se verificó el comportamiento en runtime durante este relevamiento.

## Resumen

Stremio Preloader contiene una aplicación Node.js/Express que integra el addon de Stremio con Torrentio y qBittorrent. Implementa consulta y ordenamiento de streams, solicitud de descargas, persistencia local de estados en JSON, registro de metadata READY, playback desde archivos locales con soporte HTTP Range y limpieza automática de contenido READY vencido.

El producto busca resolver la frustración de reproducir películas de alta calidad con interrupciones repetidas por buffering. La estrategia implementada es precargar el torrent en el servidor y servirlo desde el filesystem una vez que está completo.

La implementación de estas funciones está presente en el código, pero este relevamiento no las valida en ejecución. El proyecto no tiene una suite de pruebas configurada: el script `npm test` termina con el mensaje `Error: no test specified` y código de error. El README afirma que hubo pruebas reales de playback en un Smart TV, pero esa afirmación no se verificó aquí.

## Funcionalidades implementadas en el código

- Addon de Stremio con manifiesto para películas y series y endpoint de streams.
- Consulta de streams a Torrentio, etiquetado de estado y ordenamiento.
- Cliente de qBittorrent Web API con autenticación y operaciones de consulta, agregado, pausa, reanudación y eliminación.
- Solicitud de precarga desde playback: genera un magnet con el infohash y trackers disponibles, y agrega o reanuda el torrent.
- Registro persistente `managed-torrents.json` con los estados `pending`, `downloading`, `ready` y `error`.
- Transición a READY condicionada a `progress >= 1` y `amount_left === 0`. Al completar, obtiene el inventario desde qBittorrent y persiste `torrentName` y archivos con índice, nombre relativo y tipo.
- Playback local de registros READY, resolución por índice de archivo, comprobación de existencia y respuesta de archivo desde filesystem.
- Ruta explícita `HEAD /stremio/play`: para registros READY devuelve encabezados del archivo sin abrir un stream de lectura. Está implementada en el código, pero su comportamiento posterior al cambio todavía no se ha verificado en el navegador.
- Handler de HTTP Range con respuesta `206 Partial Content` para rangos válidos y `416` para rangos inválidos.
- Validación de rutas READY con `path.resolve()` y `path.relative()`.
- Registro en memoria de reproducciones activas para que cleanup las omita.
- Cleanup iniciado con la aplicación, con ejecución inicial y luego cada 15 minutos. La expiración se configura con `CLEANUP_HOURS` y el valor por defecto del código es 72 horas.
- Compose separados para DEV y PROD, con volúmenes compartidos entre la aplicación y qBittorrent.

## Verificación disponible

- **Pruebas automatizadas:** no configuradas. `package.json` define `test` como un comando que informa que no hay pruebas y finaliza con error.
- **Ejecución de pruebas en este relevamiento:** ninguna.
- **Pruebas HTTP, Docker o integración con qBittorrent en este relevamiento:** ninguna.
- **Verificación posterior del manejo HEAD:** pendiente. La captura de Opera GX aportada corresponde al comportamiento anterior a la corrección.
- **Pruebas manuales históricas:** el README declara playback real en Smart TV con contenido 4K HDR; no se inspeccionaron evidencias ni se reprodujo esa prueba.

Por lo tanto, las funciones listadas arriba están **implementadas según inspección de código**, pero no deben interpretarse como **verificadas mediante pruebas en este relevamiento**.

## Pendientes y observaciones conocidas

Estas observaciones describen diferencias visibles; no implican una decisión de corrección:

1. **Puerto de torrenting:** `AGENTS.md` especifica `7002`, mientras ambos Compose establecen `TORRENTING_PORT: 61205` y publican TCP/UDP en `61205`.
2. **Variables de almacenamiento PROD:** `docker-compose.prod.yml` referencia `${TORRENTS_HOST_PATH}`, pero `.env.prod` declara `INCOMPLETE_HOST_PATH` y `COMPLETED_HOST_PATH`; no declara `TORRENTS_HOST_PATH`. El Compose actual monta una ruta de descargas, no dos rutas separadas.
3. **Interpolación de Compose:** los archivos usan variables `${...}` para rutas de host. `env_file` se configura para el contenedor de la aplicación; por sí solo no proporciona valores para la interpolación del archivo Compose. El README muestra `docker compose up -d` sin indicar el archivo de entorno, mientras existen `.env.dev` y `.env.prod`.
4. **Validación de READY en streams:** cuando el registro indica `ready`, el endpoint de streams lo presenta como `[LISTO]` sin comprobar allí que el archivo siga disponible. La existencia se comprueba al solicitar playback.
5. **Registro READY inválido:** playback detecta rutas inválidas o archivos ausentes sin consultar qBittorrent, pero intenta persistir estado `error`. `AGENTS.md` describe esos casos como registros inválidos; la política exacta de estado no se resuelve en este documento.
6. **Cobertura y documentación:** no hay suite de pruebas configurada. El README indica que las instrucciones de instalación están en proceso y que la documentación de despliegue se completará antes de la primera versión estable. Las instrucciones para agentes están en `AGENTS.md`; el estado, la arquitectura y las decisiones de referencia están en `ai-docs/`.

## Estructura relevante observada

- `src/index.js`: inicialización de Express, rutas y cleanup.
- `src/controllers/stremio.controller.js`: manifiesto, streams, precarga, transición READY y playback.
- `src/controllers/torrents.controller.js`: API de gestión de torrents.
- `src/qbit.js`: cliente de qBittorrent Web API.
- `src/download-registry.js`: almacenamiento JSON del registro administrado.
- `src/playback-registry.js`: reproducciones activas en memoria.
- `src/cleanup.js`: limpieza periódica.
- `src/services/stream-sorter.js`: ordenamiento de streams.
- `src/routes/`: rutas HTTP de Stremio y torrents.
- `docker-compose.dev.yml`, `docker-compose.prod.yml`, `Dockerfile`: despliegue en contenedores.

## Lectura de este estado

- **Implementado** significa que existe una ruta o mecanismo correspondiente en el código inspeccionado.
- **Verificado** requiere pruebas automatizadas o evidencia de runtime posterior al comportamiento descrito.
- La corrección HEAD está implementada, pero no verificada después del cambio. No considerarla confirmada en el entorno del usuario hasta que este la pruebe.
- Las discrepancias de Compose y variables describen el repositorio; no implican autorización ni recomendación para corregirlas.

## Playback HEAD: estado de la corrección

Opera GX mostró una solicitud `HEAD /stremio/play` que respondió `200 OK` con `Content-Length: 11769149704`. En la implementación previa, esa solicitud tardó cerca de 7,8 minutos antes de que empezara la reproducción. El código GET abría un stream del archivo sin distinguir el método HEAD.

El código actual registra `HEAD /play` explícitamente y, para READY, devuelve metadata HTTP y termina sin crear un stream de lectura. Esta corrección está **implementada según inspección del código**; falta comprobar su tiempo de respuesta en el navegador después del cambio. No hay evidencia todavía de que el problema esté resuelto en runtime.

