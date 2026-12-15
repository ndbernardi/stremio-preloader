# Technical Decisions Reflected in the Project

This document records decisions that were agreed on or are clearly reflected in the implementation. Open observations are listed separately and are not presented as decisions.

## Persistence and READY state

### The managed registry is local JSON

Managed torrents are persisted in `managed-torrents.json`; the project does not use an external database. Writes are serialized through a queue and saved using a temporary file followed by a rename.

### qBittorrent is the source of truth during downloads

The application queries qBittorrent for in-progress torrent state and to gather the metadata needed for the READY transition. The implemented completion condition is `progress >= 1` and `amount_left === 0`.

### A READY entry must operate locally

When a torrent completes, its inventory and required metadata are persisted in the registry. READY playback and cleanup use the registry and filesystem; they do not query qBittorrent.

### Repeated access to READY metadata is cached by infoHash

During playback, the application caches only the READY entry being served, keyed by normalized infoHash. It does not cache video bytes or the full JSON registry. Requests update `lastAccessAt` and `updatedAt` in memory; when the implemented 60-second TTL expires, those timestamps are merged into the current JSON registry through the write queue. The full document is still serialized and atomically replaced, but less often than once per request.

The READY transition and other state changes continue to be persisted immediately. The cache batches activity timestamps only. Cached metadata must not recreate removed entries or change an entry that is no longer READY.

## Integrations and organization

### External provider calls go through repositories and services

`torrentio.repository.js` and `qbittorrent.repository.js` encapsulate external APIs. Controllers delegate these operations to services. `stremio.controller.js` still contains Stremio coordination logic; the extraction is partial.

The shared Torrentio base endpoint is stored as `torrentio.url` in `app.properties`, since it is stable across DEV and PROD rather than environment-specific.

### DEV and PROD use separate add-on identities

The manifest identity is stored in environment-specific properties files. `environment-discover.service.js` maps configured `NODE_ENV=dev`/`prod` to the matching properties filename suffix and normalizes the runtime value to `development`/`production` for Express. Other valid values pass through directly. DEV uses `com.dbcraft.stremio-preloader.dev` and `[DEV] Stremio Preloader`. PROD uses `com.dbcraft.stremio-preloader` and `Stremio Preloader`.

### qBittorrent configuration is prepared by the API at startup

The API startup job prepares qBittorrent's persisted WebUI username and password hash from environment values before the qBittorrent service starts. The job uses `qbittorrent.repository.js` to check API access and to apply/verify the fixed `admin` username and configured download path. It runs at API startup and is scheduled weekly. DEV and PROD Compose order qBittorrent after the proxy healthcheck so the shared config volume is prepared first.

The bundled qBittorrent service uses the fixed WebUI username `admin`. Its WebUI port and TCP/UDP torrenting port are configurable through `QBIT_PORT` and `QBIT_TORRENTING_PORT`; the admin password is supplied through `QBIT_ADMIN_PASS`. The repository URL is assembled from the fixed Compose service hostname and `QBIT_PORT`.

### Host data uses one environment root

DEV and PROD define one `DATA_PATH` in their environment files. The shared Compose file mounts its `torrents`, `qbit-config`, and `data` subdirectories into the services. Both environments use the same host subdirectory for registry files and the same explicit proxy DNS servers (`1.1.1.1` and `8.8.8.8`).

### One Compose file serves DEV and PROD

Use `docker-compose.yml` for both environments and select values with `docker compose --env-file .env.dev` or `docker compose --env-file .env.prod`. Runtime variables are explicitly mapped into the proxy container so the same selected file supplies both Compose interpolation and the API environment.

## Local playback

- The served file is selected using qBittorrent's original file index and validated to remain under the internal downloads path configured in `app.properties`.
- `HEAD /play` is explicitly routed and, for READY content, returns HTTP metadata without opening a video read stream.
- GET supports HTTP Range and serves content from the filesystem through a stream.
- Active playback is tracked in memory so cleanup can skip those torrents.

## Open observations that are not decisions

- A similar burst of `/play` requests was observed on `main` and `feature/cleanup`; the cache did not introduce the request frequency. Current logs do not identify the HTTP method, range, duration, or exact cause of each request.
- The same `main` test logged `ENOENT` while opening `/app/data/managed-torrents.json`. It has not been established whether the cache change eliminates that condition.
- The code performs one `fs.stat()` check per READY request; GET opens a stream to serve the request. Their cost has not been measured.
- There is no automated coverage for playback, HEAD, Range, concurrency, or cleanup.
- `.env.prod` is ignored and is not present in the checkout, so production values cannot be verified here.

These observations remain open and do not prescribe changes.
