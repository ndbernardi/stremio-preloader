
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

function isTorrentComplete(torrent) {
  const progress = Number(torrent.progress);
  const amountLeft = Number(torrent.amount_left);

  return (
    Number.isFinite(progress) &&
    progress >= 1 &&
    Number.isFinite(amountLeft) &&
    amountLeft === 0
  );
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
    const expirationMs =
      config.cache.cleanupHours * 60 * 60 * 1000;

    for (const [hash, entry] of Object.entries(registry)) {
      try {
        const torrent = qbit.findTorrentByHash(
          torrents,
          hash
        );

        if (!torrent) {
          continue;
        }

        if (!isTorrentComplete(torrent)) {
          continue;
        }

        const state = String(torrent.state || '').toLowerCase();

        if ([
          'error',
          'missingfiles',
          'unknown',
        ].includes(state)) {
          continue;
        }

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

        if (now - lastActivity < expirationMs) {
          continue;
        }

        if (playbackRegistry.isActive(hash)) {
          console.log(
            `[Cleanup] Playback active, skipping: ${hash}`
          );

          continue;
        }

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

        const torrentId = String(torrent.hash).toLowerCase();

        console.log(
          `[Cleanup] Removing expired torrent: ${hash} (qBittorrent ID: ${torrentId})`
        );

        await qbit.deleteTorrent(torrentId, true);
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
    console.error(
      '[Cleanup] Cleanup cycle failed:',
      error.message
    );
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

  runCleanup();

  cleanupTimer = setInterval(
    runCleanup,
    CLEANUP_INTERVAL_MS
  );

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
}

module.exports = {
  start,
  runCleanup,
};
