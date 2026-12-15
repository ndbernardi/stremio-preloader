# Current Project Status

**Review date:** 2026-12-15  
**Branch reviewed:** `feature/qbitAuto`
**Basis:** inspection of the current code, manual tests of the DEV proxy in Docker, and a successful DEV Compose rebuild on 2026-12-15. No automated tests were run and no production deployment was performed.

## Summary

Stremio Preloader is a Node.js/Express application that integrates the Stremio add-on with Torrentio and qBittorrent. It requests preloads, persists torrent states and file inventories in `managed-torrents.json`, and serves READY torrent files from the local filesystem.

The project aims to prevent buffering interruptions during high-quality playback by preloading the torrent and serving the completed file from local storage.

## Implemented functionality

- Stremio add-on for movies and series, with a manifest and stream endpoint.
- Add-on identity configured through `ADDON_ID` and `ADDON_NAME`. `.env.dev` defines a DEV identity distinct from the production identity used by default.
- Torrentio integration through `src/repositories/torrentio.repository.js` and qBittorrent integration through `src/repositories/qbittorrent.repository.js`.
- Services between controllers and repositories: `stremio.service.js` and `torrents.service.js`.
- Stream sorting, status presentation, and qBittorrent lookup only when not all streams are registered as READY.
- Torrent preloading, resuming stopped torrents, and concurrent operation locks keyed by hash.
- Persistent JSON registry with `pending`, `downloading`, `ready`, and `error` states.
- READY transition based on `progress >= 1` and `amount_left === 0`, with the file inventory persisted from qBittorrent.
- Local playback of READY entries from the filesystem, file selection by index, path validation, and HTTP Range support.
- Explicit `HEAD /stremio/play` route that returns file metadata without opening a video read stream.
- In-memory cache of the READY playback entry, indexed by normalized infoHash. It does not store the video or the complete JSON registry.
- `lastAccessAt` and `updatedAt` are updated in memory on each READY request and persisted in a batch when the 60-second TTL expires.
- Registry writes still use the existing write queue and temporary-file-plus-rename flow. READY entries and other state changes are persisted when they occur; only playback activity timestamps are deferred.
- Automatic cleanup of expired READY content, protected by entries recorded as active in `playback-registry.js`.
- qBittorrent bootstrap configuration in `jobs/qbitconfig.job.js`: at API startup it writes WebUI credentials into the mounted qBittorrent config before the API becomes healthy; after qBittorrent starts, it uses the qBittorrent repository to verify connectivity and apply the configured username and download path when they differ. It retries weekly after startup.
- DEV and PROD Compose start the proxy first and start qBittorrent after the proxy healthcheck succeeds. The proxy and qBittorrent share the configured qBittorrent config volume. PROD retains its configured DNS servers.
- Separate DEV and PROD Compose files; `.env.example` contains example values and placeholders.

## Verification performed

- **Automated test suite:** none is configured. `npm test` and other automated tests were not run.
- **HEAD on the `feature/cleanup` DEV proxy:** five manual requests to Dune's READY file returned HTTP 200 after fixing a variable-scope error found during the first attempt.
- **Deferred persistence:** the JSON timestamp was unchanged immediately after those requests; Dune's `lastAccessAt` changed after the cache TTL expired. During playback, `lastAccessAt` was also observed updating while requests continued.
- **Manual Dune playback in DEV:** logs showed repeated requests served as READY, with no errors during the observed interval. This verifies only that environment and movie.
- **Comparison with `main`:** playing Dune through the DEV proxy built from `main` also produced a burst of `/play` requests (56 requests and 55 READY-serving messages between 08:14:49Z and 08:15:43Z). The request frequency was therefore not introduced by the `feature/cleanup` cache.
- **ENOENT on the baseline:** during that `main` test, the proxy logged `ENOENT` while opening `/app/data/managed-torrents.json`. It has not been established whether the `feature/cleanup` cache resolves this issue.
- **Production:** this version has not been deployed to or verified in production.
- **qBittorrent bootstrap in DEV:** `docker compose --env-file .env.dev -f docker-compose.dev.yml up -d --build` completed; `stremio-proxy` became healthy and qBittorrent started. Proxy logs confirmed credentials preparation, repository authentication, and that the configured settings already matched. `GET http://localhost:7000/qbittorrent` returned HTTP 200 with qBittorrent version `v5.3.1`.
- **qBittorrent password update in DEV:** after changing `QBIT_PASS`, force-recreating the Compose services caused the API to prepare the persisted config before qBittorrent started. The job authenticated and applied/verified preferences; a login to `http://localhost:7001/api/v2/auth/login` using the current `.env.dev` credentials returned HTTP 204, and the user confirmed WebUI login. The effective qBittorrent `save_path` was verified as `/downloads/torrents`, mounted from the configured host torrent directory.

Manual verification does not prove behavior for all clients, files, or concurrency conditions. Performance was not benchmarked with a registry containing 1,500 movies.

## Known pending items and observations

1. `/play` logs do not include the HTTP method, `Range` header, bytes served, or request duration. Request frequency alone cannot show how many requests open a video stream or how much content they read.
2. READY playback avoids repeated JSON reads while an entry is cached, but each request still calls `stat()` on the media file; each GET opens a stream to serve the requested content.
3. A pending `lastAccessAt` update can be lost if the process exits before the TTL expires. READY registration and other state changes do not depend on this deferred write.
4. `ENOENT` for `managed-torrents.json` was observed on `main`; its cause and resolution remain unknown.
5. `src/controllers/stremio.controller.js` still contains a large part of the Stremio flow, even though Torrentio and qBittorrent API access now goes through services and repositories.
6. `AGENTS.md` specifies torrenting port `7002`; both Compose files configure `TORRENTING_PORT` and publish TCP/UDP port `61205`.
7. `.env.prod` is ignored and is not present in this checkout, so its values cannot be checked here. `docker-compose.prod.yml` expects host variables such as `TORRENTS_HOST_PATH`, `QBIT_CONFIG_PATH`, and `APP_DATA_PATH`.
8. The README does not consistently explain how to pass the environment file to Compose for host-path interpolation.
9. There is no automated coverage for playback, HEAD, Range, cleanup, or concurrency.
10. qBittorrent startup configuration and password update after Compose recreation are manually verified in DEV. The weekly scheduled execution has not been independently exercised. No automated coverage is configured for this job.

These observations describe known limits or differences. They do not authorize or prescribe fixes.
