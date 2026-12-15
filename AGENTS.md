# AGENTS.md — Stremio Preloader

## 1. Propósito del proyecto

Stremio Preloader es un addon y proxy local para Stremio, desarrollado con Node.js y Docker.

Su objetivo es precargar contenido mediante torrents antes de reproducirlo, evitando interrupciones por buffering durante la reproducción, especialmente en archivos 4K de gran tamaño (20–100 GB o más).

El proyecto nació de una frustración concreta: intentar ver una película de alta calidad y sufrir interrupciones constantes mientras el reproductor carga el buffer. La precarga y la reproducción local buscan evitar esa experiencia.

La reproducción de contenido completamente descargado debe realizarse desde el almacenamiento local, sin depender de la velocidad de Internet.

Objetivos principales:

- Inicio de reproducción lo más rápido posible.
- Evitar buffering durante la reproducción.
- Priorizar siempre los archivos locales completos.
- Automatizar la gestión de descargas.
- Mantener una arquitectura sencilla y mantenible.
- No depender de una base de datos externa.
- Facilitar la instalación y configuración (plug & play).

## 2. Instrucciones obligatorias para Codex

Antes de realizar cualquier tarea:

1. Leer estas instrucciones en el `AGENTS.md` de la raíz. Si existe otro `AGENTS.md` en un directorio padre o en un subdirectorio relevante, leer también esas instrucciones.
2. Leer `ai-docs/CURRENT-STATUS.md` para conocer el estado real y los límites de verificación.
3. Consultar `ai-docs/ARCHITECTURE.md` al analizar un flujo o responsabilidad del sistema.
4. Consultar `ai-docs/DECISIONS.md` antes de proponer cambios que puedan afectar decisiones existentes.
5. Inspeccionar los archivos reales involucrados. El código y el comportamiento observado tienen prioridad sobre una descripción documental que pudiera estar desactualizada.

### Propósito de `ai-docs/`

`ai-docs/` contiene el contexto de referencia escrito para agentes de IA que se incorporen al proyecto. Debe permitir entender el motivo del producto, su estado vigente, su arquitectura y sus decisiones sin reconstruir el contexto desde conversaciones anteriores.

Estos documentos son referencias de conocimiento, no una bitácora. Describen el estado actual y las reglas que siguen vigentes; no deben convertirse en una secuencia cronológica de cambios. Distinguir siempre entre comportamiento implementado, comportamiento observado en runtime y comportamiento verificado mediante pruebas.

### Autorización obligatoria antes de modificar

Codex debe trabajar bajo demanda y respetar estrictamente las instrucciones del usuario.

**Está prohibido realizar cambios sin una orden explícita del usuario.**

Esto incluye:

- Modificar archivos existentes.
- Crear archivos o carpetas.
- Eliminar archivos.
- Refactorizar código.
- Cambiar configuraciones.
- Instalar, actualizar o eliminar dependencias.
- Ejecutar scripts que modifiquen el proyecto.
- Aplicar correcciones automáticamente.
- Modificar documentación.

#### Flujo de trabajo obligatorio

1. El usuario plantea una tarea o problema.
2. Codex inspecciona y analiza el código necesario, sin modificarlo.
3. Codex explica qué encontró y propone una solución.
4. Codex espera la autorización explícita del usuario.
5. Solamente después de recibir autorización puede realizar los cambios aprobados.
6. Una vez terminados, informa exactamente qué modificó y qué pruebas ejecutó.

#### Límites de autorización

- Pedir una opinión o análisis NO autoriza modificaciones.
- Solicitar investigar un problema NO autoriza corregirlo.
- Solicitar una propuesta NO autoriza implementarla.
- Autorizar un cambio específico NO autoriza modificaciones adicionales.
- Si durante una tarea aparece la necesidad de modificar otros archivos o ampliar el alcance, debe solicitar autorización nuevamente.
- La autorización para una tarea no constituye autorización permanente para tareas futuras.

**La decisión final sobre qué se modifica, cuándo se modifica y qué cambios se aceptan siempre pertenece al usuario.**

No asumir autorizaciones implícitas ni actuar por iniciativa propia.

### Reglas generales de trabajo

- Priorizar evidencia real: código, logs, respuestas HTTP y comportamiento observado.
- No inventar problemas ni anticipar escenarios hipotéticos innecesarios.
- No agregar complejidad preventiva sin una necesidad demostrada.
- Proponer el cambio mínimo que resuelva el problema identificado.
- No modificar módulos que no estén relacionados con la tarea autorizada.
- No reemplazar funcionalidades existentes sin comprender sus dependencias.
- No asumir que una implementación funciona sin probarla.
- No marcar funcionalidades como terminadas sin evidencia.
- Mantener compatibilidad entre los módulos.
- Explicar brevemente qué se propone modificar y por qué.
- Cuando se modifique un archivo, presentar el archivo completo y no fragmentos, salvo que el usuario solicite expresamente una modificación puntual.

Si falta información para realizar un cambio correctamente, solicitar únicamente la información necesaria.

## 3. Arquitectura general

Responsabilidades:

### Torrentio

Proveedor encargado de descubrir y devolver streams disponibles.

Debe mantenerse desacoplado del resto del sistema para permitir reemplazarlo por otro proveedor en el futuro.

### Stremio Preloader

Responsabilidades:

- Implementar el addon de Stremio.
- Consultar el proveedor de streams.
- Identificar torrents.
- Administrar solicitudes de precarga.
- Consultar qBittorrent cuando corresponda.
- Mantener el registro persistente.
- Identificar contenido completamente descargado.
- Servir archivos locales mediante HTTP.
- Priorizar la reproducción local.

### qBittorrent

Motor de descargas torrent.

Es la fuente de verdad para el estado de las descargas mientras están en proceso y durante la transición a READY.

### Filesystem

Almacenamiento físico de los archivos descargados.

Una vez que un contenido alcanza READY, su administración debe depender del registro persistente y del filesystem, no de qBittorrent.

### managed-torrents.json

Registro persistente de torrents administrados por Stremio Preloader.

No utilizar una base de datos externa.

### playback-registry.js

Registro en memoria de reproducciones activas.

Debe utilizarse para evitar que cleanup elimine contenido que está siendo reproducido.

## 4. Regla fundamental: READY

Esta es una de las decisiones arquitectónicas más importantes del proyecto.

Cuando un torrent termina de descargarse, Stremio Preloader debe realizar todas las consultas necesarias a qBittorrent para obtener la información necesaria para construir su registro READY.

Una vez completado ese proceso:

**No volver a consultar qBittorrent para ese torrent.**

Esto aplica a:

- Playback.
- Solicitudes de streams/status.
- Cleanup.
- Acceso a archivos locales.
- Verificaciones posteriores de contenido READY.

La información necesaria debe quedar persistida en `managed-torrents.json`.

Si un registro READY existe pero sus archivos físicos ya no están disponibles, debe detectarse el problema y manejarse como un registro inválido. No consultar qBittorrent ni reiniciar automáticamente la descarga en esa solicitud.

## 5. Estados de los torrents

Estados acordados:

- `pending`: solicitud de precarga registrada.
- `downloading`: descarga en curso.
- `ready`: contenido completamente descargado e inventariado.
- `error`: error durante el procesamiento.

Representación visual en Stremio:

| Estado interno | Estado visible |
|---|---|
| pending | [PENDIENTE] |
| downloading | [EN DESCARGA - ETA] |
| ready | [LISTO] |
| error | [ERROR] |

El estado [LISTO] significa que el contenido está completo y disponible localmente.

No utilizar [LISTO EN DISCO].

## 6. Criterios para declarar READY

No utilizar tamaños estimados de Torrentio ni tamaños anunciados por el proveedor.

La comprobación de completitud debe basarse en qBittorrent:

- `progress >= 1`
- `amount_left === 0`

Una vez confirmada la completitud:

1. Obtener los datos reales del torrent.
2. Obtener el inventario de archivos mediante qBittorrent.
3. Resolver la ubicación real del contenido.
4. Validar que las rutas sean seguras.
5. Identificar los tipos de archivo.
6. Persistir toda la metadata necesaria.
7. Marcar el torrent como READY.

No marcar READY si falta metadata necesaria.

## 7. Estructura del registro READY

Ejemplo:

```json
{
  "b209a0670dad752ae5451e75ab496770831729e9": {
    "status": "ready",
    "torrentName": "Insidious 2010 UHD 4K",
    "files": [
      {
        "index": 0,
        "name": "Extras/Poster.jpg",
        "type": "other"
      },
      {
        "index": 1,
        "name": "Movie/Insidious.mkv",
        "type": "video"
      },
      {
        "index": 2,
        "name": "Subtitles/Insidious.srt",
        "type": "subtitle"
      }
    ],
    "lastAttemptAt": "2026-12-15T00:40:37.702Z",
    "lastAccessAt": "2026-12-15T00:40:37.702Z",
    "completedAt": "2026-12-15T00:40:37.702Z",
    "updatedAt": "2026-12-15T00:40:37.702Z"
  }
}
```

Reglas:

- `torrentName`: nombre real de la carpeta o raíz del contenido.
- `files`: inventario completo de archivos.
- `index`: índice original asignado por qBittorrent.
- `name`: ruta relativa del archivo dentro de la raíz del contenido.
- `type`: `video`, `subtitle` u `other`.
- No guardar tamaños de archivos.
- No guardar `lastMessage` cuando el estado sea READY.
- Conservar los nombres originales, incluyendo Unicode, espacios, paréntesis y caracteres especiales.

El inventario es plano: las carpetas se representan mediante rutas relativas dentro de `files[].name`.

No crear registros independientes para las carpetas.

El índice no representa una posición dentro de una carpeta. Es el identificador de archivo asignado por qBittorrent.

Para resolver un archivo solicitado por Stremio, utilizar:

```js
files.find(file => file.index === Number(fileIdx))
```

Después construir la ruta física utilizando `torrentName` y `name`.

## 8. Seguridad de rutas

Toda ruta recibida o construida debe validarse.

Utilizar `path.resolve()` y `path.relative()` para impedir path traversal.

Nunca permitir que un nombre de archivo termine resolviendo fuera del directorio de descargas.

Conservar las rutas relativas y los nombres originales.

No asumir que el archivo principal está directamente en la raíz del torrent.

Las películas pueden encontrarse dentro de uno o varios niveles de subdirectorios.

## 9. Reproducción local

Regla prioritaria:

**Si el contenido está completo y disponible localmente, siempre se debe utilizar el archivo local.**

No recurrir a Internet cuando existe una copia READY válida.

El playback READY debe utilizar exclusivamente:

- `managed-torrents.json`.
- `playback-registry.js`.
- Filesystem.

No consultar qBittorrent para localizar ni validar nuevamente contenido READY.

No implementar streaming parcial.

El proxy debe soportar correctamente las solicitudes HTTP Range, necesarias para la reproducción, búsqueda y saltos de posición.

Verificar el comportamiento de los códigos HTTP correspondientes, especialmente `206 Partial Content`.

## 10. Cleanup

Configuración acordada:

- Expiración: 72 horas sin actividad.
- Frecuencia de comprobación: cada 15 minutos.

Reglas:

- No eliminar contenido incompleto.
- No eliminar contenido en reproducción.
- Eliminar contenido READY vencido.
- Eliminar el registro persistente correspondiente.
- Utilizar exclusivamente registry y filesystem para READY.
- No consultar qBittorrent para contenido READY.

La limpieza debe ser automática.

## 11. Docker y entornos

El proyecto se desarrolla inicialmente en Windows mediante Docker Desktop.

Producción se ejecuta en Debian.

No asumir rutas específicas de almacenamiento del host.

La configuración debe provenir de variables de entorno.

Puertos acordados:

| Servicio | Puerto |
|---|---:|
| Stremio Preloader | 7000 |
| qBittorrent WebUI | 7001 |
| qBittorrent torrenting | 7002 |

Imagen de qBittorrent:

`lscr.io/linuxserver/qbittorrent:latest`

Timezone:

`America/Argentina/Buenos_Aires`

Separar configuraciones DEV y PROD.

Archivos de entorno:

- `.env.dev`
- `.env.prod`

Los secretos nunca deben quedar hardcodeados en código ni en archivos versionados.

Para Windows DEV, Docker Compose debe iniciarse utilizando el archivo de entorno correspondiente.

## 12. Seguridad y permisos

- No hardcodear contraseñas.
- No incluir tokens ni credenciales en logs.
- No versionar archivos `.env`.
- No realizar cambios de permisos amplios.
- No utilizar `chmod 777`.
- En Linux, modificar permisos únicamente sobre las carpetas específicas necesarias.
- No realizar deploys ni modificaciones en producción sin autorización explícita del usuario.

## 13. Preferencias de desarrollo

El usuario prioriza:

- Simplicidad.
- Automatización fiable.
- Plug & play.
- Mantenibilidad.
- Rendimiento real.
- Cambios pequeños y verificables.
- Documentación clara.

Evitar:

- Sobreingeniería.
- Refactorizaciones innecesarias.
- Dependencias adicionales sin justificación.
- Soluciones basadas en hipótesis no verificadas.
- Cambios preventivos que no respondan a un problema real.

Cuando sea posible automatizar de manera fiable una tarea, automatizarla.

Los pasos manuales inevitables deben documentarse con instrucciones claras, motivos y solución de problemas.

## 14. Git y deploys

Codex puede leer y modificar el código local y ejecutar pruebas de desarrollo autorizadas.

El usuario conserva el control de:

- Git.
- Commits.
- Push.
- Deploys.
- Servidor Debian.
- Configuración productiva.

No ejecutar operaciones de Git ni deploys salvo solicitud explícita.

No modificar producción automáticamente.

## 15. Documentación

Mantener actualizados estos documentos cuando el usuario autorice cambios de documentación:

- `AGENTS.md`: propósito, restricciones y forma de trabajo para agentes.
- `ai-docs/CURRENT-STATUS.md`: capacidades actuales, verificación disponible y observaciones abiertas.
- `ai-docs/ARCHITECTURE.md`: componentes, flujos, contratos y persistencia reales.
- `ai-docs/DECISIONS.md`: decisiones acordadas y mecanismos que el código refleja claramente.

Al finalizar una tarea autorizada:

1. Actualizar `ai-docs/CURRENT-STATUS.md` cuando cambie el estado del proyecto, describiendo el estado vigente y su verificación; no agregar una entrada de bitácora.
2. Registrar decisiones nuevas en `ai-docs/DECISIONS.md` solo cuando hayan sido acordadas o estén claramente reflejadas en la implementación. No elevar observaciones a decisiones.
3. Actualizar `ai-docs/ARCHITECTURE.md` si cambian responsabilidades, interfaces o flujos.
4. No declarar una funcionalidad terminada sin haberla verificado.

No inventar información que no esté confirmada por el código o las pruebas.

## Instrucción final

La prioridad es continuar el proyecto existente respetando su arquitectura y decisiones.

Antes de modificar cualquier cosa, entender cómo funciona actualmente.

No reinventar funcionalidades que ya están implementadas.

No cambiar decisiones arquitectónicas por preferencias personales.

Ante un problema, investigar primero los logs y el código real, identificar la causa y proponer el cambio mínimo necesario.

**Ninguna modificación está autorizada por defecto. Codex debe esperar siempre una orden explícita del usuario antes de cambiar archivos, crear o eliminar contenido, ejecutar acciones que alteren el proyecto o modificar documentación.**

La estabilidad y la simplicidad del proyecto tienen prioridad sobre agregar funcionalidades o abstracciones innecesarias.

## Uso del contexto por agentes entrantes

- Tratar `ai-docs/CURRENT-STATUS.md` como una fotografía del código, no como una promesa de que cada capacidad ya fue probada.
- Usar `ai-docs/ARCHITECTURE.md` para orientarse y luego confirmar los detalles en los módulos indicados.
- Usar `ai-docs/DECISIONS.md` para reconocer decisiones establecidas y revisar las observaciones antes de inferir que una discrepancia fue resuelta.
- Incorporar al análisis los logs, respuestas HTTP, encabezados y tiempos que aporte el usuario.
- No afirmar que un cambio resolvió un problema hasta que exista evidencia posterior al cambio.
