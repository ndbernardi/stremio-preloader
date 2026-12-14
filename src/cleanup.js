
const config = require('./config');
const qbit = require('./qbit');
const downloadRegistry = require('./download-registry');
const playbackRegistry = require('./playback-registry');

const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

let cleanupRunning = false;
let cleanupTimer = null;

function getLastActivity(entry) {
  const timestamps = [
    entry.completedAt,
    entry.lastAccessAt,
  ]
    .filter(Boolean)
    .map(value => new Date(value).getTime())
    .filter(Number.isFinite);

  return timestamps.length > 0
    ? Math.max(...timestamps)
    : null;
}

async function runCleanup() {
  if (cleanupRunning) {
    return;
  }

  cleanupRunning = true;

  try {
    const registry = await downloadRegistry.readRegistry();
    const torrents = await qbit.getTorrents();

    const now = Date.now();
    const expirationMs = config.cache.cleanupHours * 60 * 60 * 1000;

    for (const [hash, entry] of Object.entries(registry)) {
      try {
        const normalizedHash = hash.toLowerCase();

        // La clave del registro es el infoHash v1.
        // Buscamos el torrent por infohash_v1, infohash_v2
        // o por su TorrentID si todavía coincide con el v1.
        const torrent = qbit.findTorrentByHash(
          torrents,
          normalizedHash
        );

        // Solo administramos torrents registrados por nuestro addon.
        if (!torrent) {
          continue;
        }

        // Nunca eliminamos descargas incompletas.
        const progress = Number(torrent.progress);

        if (!Number.isFinite(progress) || progress < 1) {
          continue;
        }

        const state = String(torrent.state || '').toLowerCase();

        const errorStates = [
          'error',
          'missingfiles',
          'unknown',
        ];

        if (errorStates.includes(state)) {
          continue;
        }

        // La primera vez que detectamos una descarga completa,
        // establecemos su fecha de finalización.
        let currentEntry = entry;

        if (!currentEntry.completedAt) {
          currentEntry = await downloadRegistry.markCompleted(hash);

          if (!currentEntry) {
            continue;
          }
        }

        const lastActivity = getLastActivity(currentEntry);

        if (!lastActivity) {
          continue;
        }

        const elapsed = now - lastActivity;

        if (elapsed < expirationMs) {
          continue;
        }

        // Nunca eliminamos archivos que están siendo reproducidos.
        if (playbackRegistry.isActive(hash)) {
          console.log(
            `[Cleanup] Playback active, skipping: ${hash}`
          );

          continue;
        }

        // Releemos el registro justo antes de eliminar.
        const latestEntry = await downloadRegistry.get(hash);

        if (!latestEntry) {
          continue;
        }

        const latestActivity = getLastActivity(latestEntry);

        if (
          !latestActivity ||
          Date.now() - latestActivity < expirationMs
        ) {
          continue;
        }

        if (playbackRegistry.isActive(hash)) {
          continue;
        }

        // Las operaciones de qBittorrent utilizan su TorrentID,
        // que puede ser distinto del infoHash v1 del registro.
        const torrentId = String(torrent.hash).toLowerCase();

        console.log(
          `[Cleanup] Removing expired torrent: ${hash} (qBittorrent ID: ${torrentId})`
        );

        // true indica que qBittorrent también debe borrar los archivos.
        await qbit.deleteTorrent(torrentId, true);

        // El registro se elimina usando su identidad estable v1.
        await downloadRegistry.remove(hash);

        console.log(
          `[Cleanup] Successfully removed: ${hash}`
        );
      } catch (error) {
        console.error(
          `[Cleanup] Failed processing ${hash}:`,
          error.message
        );
      }
    }
  } catch (error) {
    console.error('[Cleanup] Cleanup cycle failed:', error.message);
  } finally {
    cleanupRunning = false;
  }
}

function start() {
  if (cleanupTimer) {
    return;
  }

  console.log(
    `[Cleanup] Started. Expiration: ${config.cache.cleanupHours} hours.`
  );

  // Primera revisión al iniciar la API.
  runCleanup();

  cleanupTimer = setInterval(() => {
    runCleanup();
  }, CLEANUP_INTERVAL_MS);

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
}

module.exports = {
  start,
  runCleanup,
};
