# AGENTS.md — Stremio Preloader

## 1. Project purpose

Stremio Preloader is a local Stremio add-on and proxy built with Node.js and Docker.

Its goal is to preload content through torrents before playback, preventing buffering interruptions, especially with large 4K files (20–100 GB or more).

The project began with a specific frustration: trying to watch a high-quality movie and facing constant interruptions while the player buffers. Preloading and local playback are intended to prevent that experience.

Fully downloaded content must be played from local storage, independently of Internet speed.

Main goals:

- Start playback as quickly as possible.
- Prevent buffering during playback.
- Always prioritize complete local files.
- Automate download management.
- Keep the architecture simple and maintainable.
- Avoid requiring an external database.
- Make installation and configuration easy (plug and play).

## 2. Mandatory instructions for Codex

Before starting any task:

1. Read the root `AGENTS.md`. If another `AGENTS.md` exists in a parent directory or relevant subdirectory, read it too.
2. Read `ai-docs/CURRENT-STATUS.md` to understand the actual state and verification limits.
3. Consult `ai-docs/ARCHITECTURE.md` when analyzing a flow or responsibility.
4. Consult `ai-docs/DECISIONS.md` before proposing changes that could affect existing decisions.
5. Inspect the actual files involved. Code and observed behavior take priority over documentation that may be outdated.

### Purpose of `ai-docs/`

`ai-docs/` contains reference context written for AI agents joining the project. It should explain the product's purpose, current state, architecture, and decisions without requiring agents to reconstruct context from prior conversations.

These documents are knowledge references, not a change log. They describe the current state and rules that remain in force; they must not become a chronological sequence of changes. Always distinguish implemented behavior, behavior observed at runtime, and behavior verified through tests.

### Explicit authorization required before changes

Codex must work on demand and strictly follow the user's instructions.

**Changes without an explicit user instruction are prohibited.**

This includes:

- Modifying existing files.
- Creating files or folders.
- Deleting files.
- Refactoring code.
- Changing configuration.
- Installing, updating, or removing dependencies.
- Running scripts that modify the project.
- Applying fixes automatically.
- Modifying documentation.

#### Required workflow

1. The user describes a task or problem.
2. Codex inspects and analyzes the relevant code without modifying it.
3. Codex explains what it found and proposes a solution.
4. Codex waits for the user's explicit authorization.
5. Only after receiving authorization may Codex make the approved changes.
6. When finished, Codex reports exactly what it changed and which tests it ran.

#### Limits of authorization

- Asking for an opinion or analysis does NOT authorize changes.
- Asking to investigate a problem does NOT authorize fixing it.
- Asking for a proposal does NOT authorize implementation.
- Authorizing one specific change does NOT authorize additional changes.
- If a task requires changing other files or expanding scope, ask for authorization again.
- Authorization for one task is not ongoing authorization for future tasks.

**The user always makes the final decision about what is changed, when it is changed, and which changes are accepted.**

Do not assume implied authorization or act on your own initiative.

### General working rules

- Prioritize real evidence: code, logs, HTTP responses, and observed behavior.
- Do not invent problems or anticipate unnecessary hypothetical scenarios.
- Do not add preventive complexity without a demonstrated need.
- Propose the smallest change that addresses the identified problem.
- Do not modify modules unrelated to the authorized task.
- Do not replace existing functionality without understanding its dependencies.
- Do not assume an implementation works without testing it.
- Do not mark functionality as complete without evidence.
- Preserve compatibility between modules.
- Briefly explain what you propose to change and why.
- When modifying a file, present the complete file rather than fragments, unless the user explicitly requests a focused change.

If information is missing, ask only for what is necessary to proceed correctly.

## 3. General architecture

Responsibilities:

### Torrentio

Provider responsible for discovering and returning available streams.

Keep it decoupled from the rest of the system so another provider can replace it in the future.

### Stremio Preloader

Responsibilities:

- Implement the Stremio add-on.
- Query the stream provider.
- Identify torrents.
- Manage preload requests.
- Query qBittorrent when appropriate.
- Maintain the persistent registry.
- Identify fully downloaded content.
- Serve local files over HTTP.
- Prioritize local playback.

### qBittorrent

Torrent download engine.

It is the source of truth for download status while a torrent is in progress and during its transition to READY.

### Filesystem

Physical storage for downloaded files.

Once content reaches READY, its management must depend on the persistent registry and filesystem, not qBittorrent.

### `managed-torrents.json`

Persistent registry of torrents managed by Stremio Preloader.

Do not use an external database.

### `playback-registry.js`

In-memory registry of active playback requests.

Use it to prevent cleanup from deleting content that is being played.

## 4. Fundamental READY rule

This is one of the project's most important architectural decisions.

When a torrent finishes downloading, Stremio Preloader must perform all necessary qBittorrent queries to obtain the information required to build its READY registry entry.

After that process is complete:

**Never query qBittorrent for that torrent again.**

This applies to:

- Playback.
- Stream/status requests.
- Cleanup.
- Local file access.
- Later checks of READY content.

All required information must be persisted in `managed-torrents.json`.

If a READY entry exists but its physical files are unavailable, detect and handle it as an invalid registry entry. Do not query qBittorrent or automatically restart the download as part of that request.

## 5. Torrent states

Agreed states:

- `pending`: preload request registered.
- `downloading`: download in progress.
- `ready`: content fully downloaded and inventoried.
- `error`: processing error.

Stremio UI representation:

| Internal state | Visible state |
|---|---|
| pending | [PENDIENTE] |
| downloading | [EN DESCARGA - ETA] |
| ready | [LISTO] |
| error | [ERROR] |

The `[LISTO]` state means the content is complete and available locally.

Do not use `[LISTO EN DISCO]`.

## 6. READY criteria

Do not use Torrentio estimates or provider-advertised file sizes.

Completion must be confirmed by qBittorrent:

- `progress >= 1`
- `amount_left === 0`

After confirming completion:

1. Obtain the real torrent data.
2. Obtain the file inventory from qBittorrent.
3. Resolve the actual content location.
4. Validate that paths are safe.
5. Identify file types.
6. Persist all required metadata.
7. Mark the torrent READY.

Do not mark a torrent READY if required metadata is missing.

## 7. READY registry structure

Example:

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

Rules:

- `torrentName`: actual content folder or root name.
- `files`: complete file inventory.
- `index`: original file index assigned by qBittorrent.
- `name`: file path relative to the content root.
- `type`: `video`, `subtitle`, or `other`.
- Do not store file sizes.
- Do not store `lastMessage` when the state is READY.
- Preserve original names, including Unicode, spaces, parentheses, and special characters.

The inventory is flat: folders are represented by relative paths in `files[].name`.

Do not create separate registry entries for folders.

The index is not a position within a folder. It is the file identifier assigned by qBittorrent.

Resolve a file requested by Stremio with:

```js
files.find(file => file.index === Number(fileIdx))
```

Then build the physical path from `torrentName` and `name`.

## 8. Path security

Validate every received or constructed path.

Use `path.resolve()` and `path.relative()` to prevent path traversal.

Never allow a filename to resolve outside the downloads directory.

Preserve relative paths and original names.

Do not assume the main video is directly under the torrent root. Movies may be nested one or more directories deep.

## 9. Local playback

Priority rule:

**If content is complete and available locally, always use the local file.**

Do not fall back to the Internet when a valid READY copy exists.

READY playback must use only:

- `managed-torrents.json`.
- `playback-registry.js`.
- The filesystem.

Do not query qBittorrent to locate or revalidate READY content.

### READY metadata cache during playback

`src/download-registry.js` keeps an in-memory cache keyed by normalized infoHash for READY entries being served:

- Cache only the READY entry and its inventory; do not cache video bytes or the complete `managed-torrents.json` object.
- On playback cache hits, update `lastAccessAt` and `updatedAt` in memory without reading or rewriting the JSON for every request.
- The implemented TTL is 60 seconds. On expiry, merge pending activity into the latest registry version, using `writeQueue` and the temporary-file-plus-rename save process.
- Merge only timestamps for an entry that still exists and remains READY. Do not recreate removed entries or revert a changed state.
- Persist the READY transition and other state changes immediately; only activity timestamp writes are deferred.
- The cache does not avoid accessing the video file: each READY request calls `fs.stat()`, and each GET streams from the filesystem.

Do not implement partial-download streaming.

The proxy must correctly support HTTP Range requests, which are required for playback, seeking, and skipping.

Verify relevant HTTP status codes, especially `206 Partial Content`.

## 10. Cleanup

Agreed configuration:

- Expiration: 72 hours without activity.
- Check frequency: every 15 minutes.

Rules:

- Do not delete incomplete content.
- Do not delete content currently being played.
- Delete expired READY content.
- Delete the corresponding persistent registry entry.
- Use only the registry and filesystem for READY content.
- Do not query qBittorrent for READY content.

Cleanup must run automatically.

## 11. Docker and environments

The project is initially developed on Windows with Docker Desktop.

Production runs on Debian.

Do not assume host storage paths.

Environment-specific runtime values, secrets, and host storage paths must come from environment variables. Shared fixed paths and service endpoints belong in `app.properties`; environment-specific add-on identity belongs in `app.dev.properties` and `app.prod.properties`, selected by `NODE_ENV`.

Agreed ports:

| Service | Port |
|---|---:|
| Stremio Preloader | `PORT` (default: 7000) |
| qBittorrent WebUI | `QBIT_PORT` (DEV default: 7001) |
| qBittorrent torrenting TCP/UDP | `QBIT_TORRENTING_PORT` (default: 61205) |

qBittorrent image:

`lscr.io/linuxserver/qbittorrent:latest`

Timezone:

`America/Argentina/Buenos_Aires`

Keep DEV and PROD configuration separate.

Environment files:

- `.env.dev`
- `.env.prod`

Never hardcode secrets in code or versioned files.

Use the shared `docker-compose.yml` for DEV and PROD, passing the corresponding environment file to Compose (for example, `docker compose --env-file .env.dev up -d`). The Compose file explicitly maps the required values into the proxy container.

## 12. Security and permissions

- Do not hardcode passwords.
- Do not include tokens or credentials in logs.
- Do not commit `.env` files.
- Do not make broad permission changes.
- Never use `chmod 777`.
- On Linux, change permissions only on the specific required folders.
- Do not deploy to or modify production without the user's explicit authorization.

## 13. Development preferences

The user prioritizes:

- Simplicity.
- Reliable automation.
- Plug-and-play setup.
- Maintainability.
- Real performance.
- Small, verifiable changes.
- Clear documentation.

Avoid:

- Overengineering.
- Unnecessary refactoring.
- Dependencies without justification.
- Solutions based on unverified assumptions.
- Preventive changes unrelated to a real problem.

When a task can be automated reliably, automate it.

Document unavoidable manual steps with clear instructions, reasons, and troubleshooting guidance.

## 14. Git and deployments

Codex may read and modify local code and run authorized development tests.

The user retains control of:

- Git.
- Commits.
- Pushes.
- Deployments.
- The Debian server.
- Production configuration.

Do not run Git operations or deploy unless explicitly requested.

Do not modify production automatically.

## 15. Documentation

When the user authorizes documentation changes, keep these documents current:

- `AGENTS.md`: project purpose, constraints, and agent workflow.
- `ai-docs/CURRENT-STATUS.md`: current capabilities, available verification, and open observations.
- `ai-docs/ARCHITECTURE.md`: actual components, flows, contracts, and persistence.
- `ai-docs/DECISIONS.md`: agreed decisions and mechanisms clearly reflected in code.

At the end of an authorized task:

1. Update `ai-docs/CURRENT-STATUS.md` when project status changes, describing the current state and its verification; do not add a chronological change-log entry.
2. Add decisions to `ai-docs/DECISIONS.md` only when they are agreed or clearly reflected in the implementation. Do not turn observations into decisions.
3. Update `ai-docs/ARCHITECTURE.md` when responsibilities, interfaces, or flows change.
4. Do not describe a feature as complete unless it has been verified.

Do not invent information that is not confirmed by code or tests.

## Final instruction

The priority is to continue the existing project while respecting its architecture and decisions.

Understand how the system currently works before changing anything.

Do not reinvent functionality that is already implemented.

Do not change architectural decisions based on personal preference.

For a problem, first investigate the actual logs and code, identify the cause, and propose the smallest necessary change.

**No change is authorized by default. Codex must always wait for explicit user instructions before changing files, creating or deleting content, running actions that modify the project, or changing documentation.**

Stability and simplicity take priority over adding features or unnecessary abstractions.

## Context for incoming agents

- Treat `ai-docs/CURRENT-STATUS.md` as a snapshot of the code, not a promise that every capability has been tested.
- Use `ai-docs/ARCHITECTURE.md` for orientation, then confirm details in the referenced modules.
- Use `ai-docs/DECISIONS.md` to identify established decisions and review open observations before assuming a discrepancy has been resolved.
- Include logs, HTTP responses, headers, and timings supplied by the user in the analysis.
- Do not claim a change fixed a problem until there is evidence collected after the change.
