# Implemented Architecture

## Scope

This document describes the structure and flows present in the current branch. It distinguishes behavior visible in code from available manual verification; it does not describe a target architecture.

## Components

### Express application

`src/index.js` loads `src/config.js` before Express so the environment discovery service can normalize `NODE_ENV` before Express is loaded. It then configures Express, CORS, middleware, routes, and cleanup startup. Before opening the HTTP listener, it calls `jobs/qbitconfig.job.js` to prepare qBittorrent's persisted WebUI credentials. It exposes `/health` for Compose health ordering and `/qbittorrent` for API connectivity checks. After the listener starts, it starts cleanup and the qBittorrent configuration job. Stremio manifest, streams, and playback are routed through `src/routes/stremio.routes.js`; torrent management is routed through `src/routes/torrents.routes.js`.

### qBittorrent configuration job

`jobs/qbitconfig.job.js` uses the fixed Compose hostname `qbittorrent`, the required `QBIT_PORT`, the fixed WebUI user `admin`, `QBIT_ADMIN_PASS`, and the internal download path. Startup preparation writes the fixed username and a qBittorrent-compatible password hash into the config file on the shared persistent config volume before qBittorrent starts. The asynchronous job verifies API access through `qbittorrent.repository.js`, compares the username and download path, and applies/verifies preferences through that repository when needed. It runs once at API startup and is scheduled weekly with `node-cron`.

The shared `docker-compose.yml` uses the selected `--env-file` for interpolation and explicitly maps the proxy's runtime variables from those values. `qbittorrent` depends on the proxy healthcheck. The proxy can become healthy after its config-file preparation and HTTP startup; qBittorrent then starts, and the job retries API connectivity during its initial run. The Compose file derives host mounts from `DATA_PATH`: `torrents`, `qbit-config`, and `data` are shared by the services, with registry data mounted from `data`. It mounts the qBittorrent config into the proxy at `/qbit-config` and sets its file path to `/qbit-config/qBittorrent/qBittorrent.conf`. Proxy DNS servers are `1.1.1.1` and `8.8.8.8`.

### Controllers

- `src/controllers/stremio.controller.js` handles the Stremio HTTP contract and still contains much of the coordination logic for streams, preloading, READY transitions, and playback.
- `src/controllers/torrents.controller.js` handles the torrent HTTP API and delegates application operations to the corresponding service.

Controllers do not call external APIs directly.

### Services

- `src/services/stremio.service.js` provides the manifest, queries Torrentio, and coordinates qBittorrent operations required by the Stremio flow. It also avoids querying qBittorrent for streams whose registry entry is READY.
- `src/services/torrents.service.js` validates magnets and coordinates torrent-management operations.
- `src/services/stream-sorter.js` sorts processed streams.

### Repositories and external integrations

- `src/repositories/torrentio.repository.js` encapsulates HTTP requests to Torrentio.
- `src/repositories/qbittorrent.repository.js` encapsulates the qBittorrent Web API, including authentication and external operations used by services.

Torrentio discovers streams. qBittorrent reports download status and provides the inventory used to create a READY entry. READY playback does not query qBittorrent.

### Persistence and files

- `src/download-registry.js` manages `managed-torrents.json` under `DATA_DIR`.
- `src/playback-registry.js` keeps an in-memory count of active playback requests by infoHash.
- `app.properties` defines the internal download path as `downloads.path` and the shared Torrentio endpoint as `torrentio.url`. `app.dev.properties` and `app.prod.properties` hold each environment's add-on identity and are selected by `NODE_ENV`. The application and qBittorrent share the `DATA_PATH/torrents` host directory mounted at the download path by Docker Compose.
- No external database is used.

## Main modules

| Module | Observed responsibility |
|---|---|
| `src/index.js` | Configures Express, routes, and cleanup; exposes qBittorrent health. |
| `jobs/qbitconfig.job.js` | Prepares persisted qBittorrent WebUI credentials before API startup completes, applies/verifies API preferences through the repository at startup, and schedules weekly runs. |
| `src/config.js` | Loads dotenv and shared plus environment-specific properties selected through `environment-discover.service.js`, validates configuration, constructs the fixed internal qBittorrent URL, and defines add-on, integration, path, and cleanup configuration. |
| `src/controllers/stremio.controller.js` | HTTP contract and coordination for streams, preloading, READY, and playback. |
| `src/controllers/torrents.controller.js` | Torrent-management HTTP contract. |
| `src/services/stremio.service.js` | Manifest, Torrentio/qBittorrent coordination, and torrent lookup rules for streams. |
| `src/services/environment-discover.service.js` | Resolves the properties filename suffix and normalizes `NODE_ENV=dev`/`prod` to `development`/`production` for Express; other valid environment names pass through. |
| `src/services/torrents.service.js` | Validation and coordination of torrent operations. |
| `src/repositories/torrentio.repository.js` | Torrentio HTTP client. |
| `src/repositories/qbittorrent.repository.js` | qBittorrent Web API client. |
| `src/download-registry.js` | JSON registry, write queue, and READY playback-entry cache. |
| `src/playback-registry.js` | In-memory active playback tracking. |
| `src/cleanup.js` | Removes expired READY content that is not marked active. |
| `src/routes/stremio.routes.js` | Manifest, streams, and HEAD/GET `/play` routes. |
| `src/routes/torrents.routes.js` | List, look up, and add torrents. |

## Persistent registry and writes

`managed-torrents.json` is an object indexed by normalized infoHash. Entries store state, timestamps, and, for READY, the inventory needed to locate files.

Registry writes are serialized through `writeQueue`. `saveRegistry()` serializes the JSON object to a temporary file and renames that file over the destination. The playback cache does not replace this persistence layer.

## Download and READY transition flow

1. The streams endpoint queries Torrentio through the service and reads the registry.
2. If any valid stream is not registered as READY, the service queries qBittorrent. If all are READY, it returns an empty torrent list and avoids that query.
3. Playback for a non-READY entry queries qBittorrent through the service and adds or resumes the torrent when appropriate.
4. Completion requires `progress >= 1` and `amount_left === 0`.
5. The application obtains the inventory from qBittorrent, validates paths and file types, and persists READY metadata in `managed-torrents.json`.
6. The transition and other state changes are saved through the queue and atomic JSON replacement.

## READY playback flow

1. `HEAD /stremio/play` and `GET /stremio/play` use the same controller. The request data contains the infoHash and optionally a file index, encoded as URL-safe Base64.
2. `playback-registry.js` tracks the request while its response remains active.
3. `download-registry.getForPlayback()` looks for a READY entry in an in-memory cache keyed by normalized infoHash. On a cache miss it reads the persistent registry; non-READY entries continue through the existing flow.
4. A cached READY entry contains only that torrent's metadata, including its inventory. It does not contain video bytes or the full JSON registry. Each request updates `lastAccessAt` and `updatedAt` in memory.
5. The TTL is 60 seconds. On expiry, pending activity is merged into the latest registry inside `writeQueue`; only that hash's timestamps are changed if the entry still exists and is still READY. Other writes also preserve cached timestamps. A removed entry or one that is no longer READY is not recreated from the cache.
6. Persistence still serializes and atomically replaces the complete JSON file because storage is one JSON document. This happens less often than once per request.
7. READY playback selects the file by its original qBittorrent index, validates that the path stays under the internal downloads path from `app.properties`, and calls `fs.stat()` once per request to prepare the response. HEAD returns headers without opening a video stream. GET uses `fs.createReadStream()` and supports HTTP ranges.
8. The READY branch does not query qBittorrent. If the path or file is unavailable, playback returns an error and attempts to persist `error` status.

The cache exists only in memory. If the process exits before the TTL expires, the pending activity timestamp can be lost; READY persistence is not delayed or replaced by the cache.

## Cleanup

Cleanup runs at startup and every 15 minutes thereafter. It reads the persistent registry, considers expired READY entries using `completedAt` and `lastAccessAt`, skips hashes recorded as active, and removes the files and registry entry. It does not query qBittorrent for READY content.

## Add-on identity and environments

`src/services/stremio.service.js` builds the manifest using `addon.id` and `addon.name` from `src/config.js`. `environment-discover.service.js` maps configured `NODE_ENV=dev`/`prod` to the matching properties suffix and normalizes the runtime value to `development`/`production` for Express. Other valid values pass through as the properties filename suffix. The config loads `app.<suffix>.properties`. DEV uses `app.dev.properties`, which defines the `.dev` ID suffix and `[DEV]` name prefix. PROD uses `app.prod.properties`, which defines the base ID and name. Shared properties remain in `app.properties`.

`docker-compose.yml` serves both environments; pass `.env.dev` or `.env.prod` through `--env-file`. It orders qBittorrent after the proxy's healthcheck, shares qBittorrent's persistent config volume with the proxy, mounts registry data from `DATA_PATH/data`, and sets proxy DNS servers to `1.1.1.1` and `8.8.8.8`. `PORT` controls the proxy listener, Compose host/container port mapping, and the port advertised in Stremio playback URLs; its default is 7000. The qBittorrent WebUI and torrenting ports are configurable through `QBIT_PORT` and `QBIT_TORRENTING_PORT`; the example defaults are 7001 and 61205 respectively.

## Verification scope

The cache, HEAD responses, and Dune playback were manually checked on the DEV proxy during this session. No automated test suite is configured. The frequency of `/play` requests is not interpreted as one request per HLS segment: the add-on logs do not record method, range, or duration.
