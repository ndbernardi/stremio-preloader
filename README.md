# Stremio Preloader

**Preload torrents before playback. Watch completed content directly from local storage.**

Stremio Preloader is a self-hosted Stremio add-on and local streaming proxy built with Node.js, Express, Docker, Torrentio, and qBittorrent.

Its purpose is simple: reduce buffering interruptions during high-quality playback by downloading content before it is played. Once a torrent is fully downloaded, playback is served directly from local storage instead of relying on the Internet connection.

The project is designed for large media files, including high-bitrate 4K content.

## Features

- **Torrent preloading:** Automatically requests torrents through qBittorrent when a Stremio stream is selected.
- **Local playback priority:** Fully downloaded content is always served from local storage.
- **No partial-download streaming:** Playback from the local filesystem is only available once the torrent is complete.
- **HTTP Range support:** Supports seeking and other playback operations that require partial content responses.
- **Automatic download management:** Tracks torrent states and resumes stopped downloads when appropriate.
- **Persistent registry:** Stores torrent states and file inventories in `managed-torrents.json`, without requiring an external database.
- **Automatic cleanup:** Removes expired completed downloads after 72 hours without activity, while protecting active playback.
- **qBittorrent configuration:** Prepares WebUI credentials before startup and verifies the required settings through the qBittorrent API.
- **Separate environments:** Supports development and production configurations through environment files.
- **Docker-based deployment:** Uses the same Docker Compose configuration for Windows development and Debian production environments.

## How it works

Stremio Preloader sits between Stremio, Torrentio, qBittorrent, and the local filesystem.

Torrentio discovers available streams. Stremio Preloader manages the preload workflow, while qBittorrent handles the actual downloads. Once a torrent is complete, the application records the required metadata and serves the file directly from disk.

### Architecture

```mermaid
flowchart TB
    ST["Stremio"]

    subgraph DOCKER["Docker · Stremio Preloader"]
        APP["Stremio Preloader<br/>Node.js · Express · Port 7000"]
        QBIT["qBittorrent<br/>WebUI · Port 7001"]
        REG[("Persistent Registry<br/>managed-torrents.json")]
        MEDIA[("Downloaded Media")]

        APP <-->|"Web API"| QBIT
        APP <-->|"Read / Write"| REG
        QBIT -->|"Downloads"| MEDIA
        APP -->|"Local playback"| MEDIA
    end

    TOR["Torrentio"]

    ST <-->|"Manifest · Streams · Playback"| APP
    APP <-->|"Stream discovery"| TOR
```

### Main components

| Component | Responsibility |
|---|---|
| Stremio | Client application for browsing and playback. |
| Torrentio | Discovers available streams. |
| Stremio Preloader | Add-on, preload orchestration, registry, and local playback proxy. |
| qBittorrent | Torrent download engine and source of truth while downloads are in progress. |
| Filesystem | Stores completed media files and serves local playback. |
| `managed-torrents.json` | Persistent torrent state and file inventory. |

## Torrent lifecycle

Each managed torrent follows one of four states:

| Internal state | Stremio status |
|---|---|
| `pending` | `[PENDIENTE]` |
| `downloading` | `[EN DESCARGA - ETA]` |
| `ready` | `[LISTO]` |
| `error` | `[ERROR]` |

A torrent is considered complete only when qBittorrent confirms both conditions:

- `progress >= 1`
- `amount_left === 0`

The application then collects the actual torrent metadata and file inventory, validates file paths, and persists the information required for local playback.

### READY means local playback

Once a torrent reaches `READY`, qBittorrent is no longer queried for that torrent.

Playback, stream status, and cleanup rely on the persistent