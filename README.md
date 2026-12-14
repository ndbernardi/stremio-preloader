# Stremio Preloader

**Smoother Stremio playback through server-side torrent preloading.**

Stremio Preloader is a lightweight, self-hosted companion for Stremio that downloads selected torrents on your server before playback.

Instead of relying entirely on your TV or streaming device to buffer large torrent streams, Stremio Preloader delegates downloading to a server running qBittorrent. Once a file is fully downloaded, playback is served directly from local storage.

Designed especially for large 4K and HDR content, it aims to reduce buffering interruptions and provide a smoother playback experience on Smart TVs and other Stremio-compatible devices.

## Features

- **Server-side preloading:** Downloads torrents on your server before playback.
- **Local playback:** Prioritizes fully downloaded files stored locally.
- **qBittorrent integration:** Uses qBittorrent as the download engine and source of truth for download status.
- **Stream sorting:** Organizes available streams through a dedicated sorting service.
- **Automatic cleanup:** Removes eligible completed downloads after a configurable retention period.
- **Lightweight architecture:** No external database required.
- **Docker-based deployment:** Designed to run on Windows and Linux.
- **Persistent storage:** Keeps download data and application state across container restarts.

## How It Works

1. Stremio Preloader retrieves available streams from Torrentio.
2. Available streams are processed and sorted.
3. When a user requests a download, the torrent is added to qBittorrent.
4. qBittorrent handles the download and reports its progress.
5. Once the torrent is complete and the local file is available, Stremio Preloader serves it from local storage.

The main idea is simple: **download on the server, play locally.**

## Architecture

```text
                 Stremio
                    |
                    v
             Stremio Preloader
                    |
          +---------+---------+
          |                   |
          v                   v
       Torrentio          qBittorrent
          |                   |
          v                   v
     Stream Sources      Torrent Download
                              |
                              v
                       Shared Storage
                              |
                              v
                       Local Playback
                              |
                              v
                         Stremio TV
```

## Requirements

- Docker Engine or Docker Desktop.
- Docker Compose.
- A Stremio account and compatible client.
- Network access between your Stremio device and the server.
- Sufficient storage for downloaded content.

## Installation

*Installation instructions are being finalized.*

The intended installation process is designed to require minimal manual configuration:

1. Clone this repository.
2. Configure the environment variables.
3. Start the Docker services.
4. Install the Stremio Preloader addon.

```bash
docker compose up -d
```

Detailed setup instructions and environment configuration will be documented before the first stable release.

## Configuration

Stremio Preloader uses environment variables to configure its services.

The configuration includes:

| Variable | Description |
|---|---|
| `PORT` | Addon HTTP port |
| `HOST_IP` | Server LAN address |
| `QBIT_URL` | qBittorrent WebUI API address |
| `QBIT_USER` | qBittorrent username |
| `QBIT_PASS` | qBittorrent password |
| `TORRENTIO_URL` | Torrentio base URL |
| `DOWNLOAD_DIR` | Download directory inside Docker |
| `CLEANUP_HOURS` | Completed download retention period |

Sensitive values should be stored in a local `.env` file and must never be committed to the repository.

## Storage

The application and qBittorrent share a download directory.

This allows the application to serve completed files without copying or moving them between containers.

Application metadata is persisted using local JSON files. No external database is required.

## Technology Stack

- Node.js
- Express
- Docker
- Docker Compose
- qBittorrent
- Torrentio

## Project Status

**Under active development.**

The core workflow has been successfully tested with real-world playback on a Smart TV, including large 4K HDR content.

The project is currently undergoing architectural improvements, automated testing, and installation simplification before its first stable release.

## Roadmap

- [ ] Refactor controllers and services into focused modules.
- [ ] Improve automated test coverage.
- [ ] Automate qBittorrent initial configuration.
- [ ] Simplify installation and environment setup.
- [ ] Improve error handling and diagnostics.
- [ ] Complete Windows and Linux deployment documentation.
- [ ] Publish the first stable release.

## Contributing

Contributions, suggestions, and bug reports are welcome.

Please open an issue before submitting major architectural changes.

## License

License to be determined before the first public release.
