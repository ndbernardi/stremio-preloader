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

Playback, stream status, and cleanup rely on the persistent registry and filesystem. This keeps completed content independent of qBittorrent's runtime state.

If a READY file is unavailable, the application reports an error rather than silently falling back to an Internet stream or restarting the download.

## Local playback

Completed files are served directly from the filesystem.

The playback implementation includes:

- File selection using the original qBittorrent file index.
- Path validation to prevent access outside the configured downloads directory.
- HTTP Range support for seeking and partial content requests.
- An explicit `HEAD` route that returns file metadata without opening a video read stream.
- Active playback tracking to prevent cleanup from deleting files currently in use.

### READY playback cache

The application maintains an in-memory cache of READY torrent metadata.

The cache:

- Stores only the metadata and file inventory for the requested torrent.
- Does not cache video bytes or the complete JSON registry.
- Uses a 60-second TTL for deferred activity timestamp persistence.
- Uses the existing write queue and temporary-file-plus-rename process when persisting changes.

The media file is still checked on each request, and each GET request opens a filesystem stream. The cache reduces repeated registry access; it is not a video cache.

## Automatic cleanup

Completed downloads expire after **72 hours without activity**.

Cleanup runs automatically:

- At application startup.
- Every 15 minutes thereafter.

Before removing content, the cleanup process checks active playback entries. Incomplete downloads and files currently being played are protected.

Cleanup uses the persistent registry and filesystem for READY content. It does not query qBittorrent for completed torrents.

## Technology stack

- Node.js
- Express
- Docker and Docker Compose
- qBittorrent
- Torrentio
- JSON-based persistent registry
- Linux filesystem and HTTP streaming

No external database is required.

## Requirements

- Docker Engine or Docker Desktop.
- Docker Compose.
- A configured host directory for persistent application and media data.
- A valid qBittorrent administrator password.
- Network access to the required services and stream provider.

Development is intended for Windows with Docker Desktop. Production is intended for Debian.

## Contributing

Contributions are welcome!

### Pull Request policy

The `dev` branch is the default branch for development and community contributions.

**All Pull Requests must target `dev`, not `main`.**

The `main` branch is reserved for stable production releases.

Expected workflow:

1. Fork the repository.
2. Create a feature or bugfix branch based on `dev`.
3. Implement and test your changes.
4. Push your branch to your fork.
5. Open a Pull Request targeting the upstream `dev` branch.
6. Wait for review and approval before merging.

Once a Pull Request is merged into `dev`, its changes will be included in the next stable release.

### Contribution guidelines

- Keep Pull Requests focused on a specific change.
- Explain what the change does and why it is necessary.
- Test changes before opening a Pull Request.
- Avoid unrelated modifications.
- Do not commit environment files, credentials, or other secrets.
- Do not open Pull Requests directly against `main`.

Please make sure your Pull Request targets `dev`.

## Installation and configuration

The project uses one shared `docker-compose.yml` for both environments.

Environment-specific values are supplied through separate files:

- `.env.dev`
- `.env.prod`

The repository includes `.env.example` with example values and placeholders.

### 1. Clone the repository

```bash
git clone https://github.com/ndbernardi/stremio-preloader.git
cd stremio-preloader
```

### 2. Create an environment file

For development:

**Windows PowerShell**

```powershell
Copy-Item .env.example .env.dev
```

**Linux**

```bash
cp .env.example .env.dev
```

Edit the selected environment file and configure the required values.

For production, create and configure `.env.prod` separately.

Do not commit environment files or expose passwords in version control.

### 3. Start the application

Development:

```bash
docker compose --env-file .env.dev up -d --build
```

Production:

```bash
docker compose --env-file .env.prod up -d --build
```

The Compose configuration uses `DATA_PATH` as the host storage root and mounts the required directories for:

- Torrent downloads.
- qBittorrent configuration.
- Application registry data.

The same internal container paths are used across environments, while host paths remain configurable.

### 4. Verify the services

The application exposes:

| Endpoint | Purpose |
|---|---|
| `/health` | Application health check. |
| `/qbittorrent` | qBittorrent API connectivity check. |

The qBittorrent service starts after the proxy health check succeeds. Its configuration job retries API connectivity while qBittorrent initializes.

### 5. Configure router port forwarding

For optimal torrent connectivity, configure port forwarding on your router.

Forward the qBittorrent peer port to the local IP address of the machine running Docker.

The default port is `61205`, but it can be customized using the `QBIT_TORRENTING_PORT` variable in the selected environment file:

- `.env.dev` for development.
- `.env.prod` for production.

The port configured on your router must match the value of `QBIT_TORRENTING_PORT`.

Configure both **TCP and UDP** protocols.

Port forwarding is not strictly required for downloading torrents, but it improves incoming peer connectivity and can help increase download availability and performance.

The qBittorrent WebUI port (`QBIT_PORT`) does not need to be exposed to the Internet.

### 6. Install the add-on in Stremio

Once the application is running, install Stremio Preloader in your Stremio client.

Use the following manifest URL:

```text
http://YOUR_SERVER_IP:7000/stremio/manifest.json
```

Replace `YOUR_SERVER_IP` with the IP address or hostname of the machine running Stremio Preloader.

To install the add-on:

1. Make sure the server is reachable from the device running Stremio.
2. Open Stremio.
3. Navigate to **Add-ons**.
4. Use the option to install an add-on by URL, if available in your client.
5. Enter the manifest URL shown above and confirm the installation.

The URL must use an address reachable from the Stremio device. Do not use `localhost` unless Stremio and the server are running on the same machine.

For development and production, use the corresponding server address and application port.

## Configuration reference

The following are the main environment settings used by the deployment:

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Selects the environment-specific application properties. |
| `PORT` | Application HTTP port. Default: `7000`. |
| `HOST_IP` | Host address used when constructing playback URLs. |
| `DATA_PATH` | Host directory used for persistent application and torrent data. |
| `QBIT_PORT` | qBittorrent WebUI port. Example default: `7001`. |
| `QBIT_TORRENTING_PORT` | qBittorrent peer port for TCP and UDP. Example default: `61205`. |
| `QBIT_ADMIN_PASS` | qBittorrent WebUI administrator password. |

The qBittorrent WebUI username is configured as `admin`.

Shared application settings, including the internal downloads path and Torrentio endpoint, are defined in `app.properties`.

Environment-specific add-on identity is defined in:

- `app.dev.properties`
- `app.prod.properties`

Development uses a separate add-on ID suffix and `[DEV]` name prefix. Production uses the base add-on identity.

## qBittorrent automation

Stremio Preloader includes an automated qBittorrent configuration job.

At startup, it prepares the persistent qBittorrent WebUI configuration with the configured administrator username and password hash before qBittorrent starts.

After qBittorrent becomes available, the job:

1. Authenticates through the qBittorrent Web API.
2. Checks the configured username and download path.
3. Applies the required preferences when they differ.
4. Verifies the resulting configuration.

The job runs during application startup and is scheduled to run weekly.

The configuration uses the persistent qBittorrent volume, so settings survive container recreation.

## Project status

A stable version has been prepared, with the main application workflow and Docker deployment configuration implemented.

The current verification status is:

- Development Compose configuration and startup manually verified.
- Application health and qBittorrent API connectivity verified in DEV.
- qBittorrent credential preparation and password update manually verified in DEV.
- READY playback, HEAD requests, and deferred registry timestamp persistence manually checked in DEV.
- Production qBittorrent startup authentication observed in user-provided logs.
- Full production playback with this version has not yet been verified.
- No automated test suite is currently configured.

Manual verification is limited to the environments, files, and playback scenarios tested. It should not be interpreted as proof of behavior under every client, file, or concurrency condition.

## Remaining work

The main areas for further validation and improvement are:

- Add automated tests for playback, HEAD, Range, cleanup, ETA formatting, concurrency, and qBittorrent configuration.
- Improve playback observability by logging HTTP method, Range headers, bytes served, and request duration.
- Investigate the previously observed `ENOENT` involving `managed-torrents.json`; its cause and resolution remain unconfirmed.
- Evaluate further separation of the Stremio controller's coordination logic as needed.

These items reflect known verification gaps and observations, not confirmed defects.

## Security

- Keep credentials in local environment files or deployment secrets.
- Never commit `.env` files.
- Do not hardcode passwords or tokens in source code.
- Avoid exposing credentials in logs.
- Apply filesystem permissions only to the specific directories that require them.
- Do not use broad permission changes such as `chmod 777`.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.

## Disclaimer

Stremio Preloader is a self-hosted software project. It does not host, provide, or distribute media content.

Users are responsible for ensuring that their use of external providers, torrents, and downloaded content complies with applicable laws and the terms of the services they use.