
const fs = require('fs/promises');
const path = require('path');
const config = require('./config');
const downloadRegistry = require('./download-registry');
const playbackRegistry = require('./playback-registry');

const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

let cleanupRunning = false;
let cleanupTimer = null;

function getLastActivity(entry) {
  const timestamps = [entry.completedAt, entry.lastAccessAt]
    .filter(Boolean)
    .map(value => new Date(value).getTime())
    .filter(Number.isFinite);

  return timestamps.length > 0 ? Math.max(...timestamps) : null;
}

function isPathInside(parent, target) {
  const relative = path.relative(parent, target);

  return relative === '' || (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

async function removeReadyContent(entry) {
  const basePath = path.resolve(config.paths.torrents);
  const torrentPath = path.resolve(basePath, entry.torrentName || '.');

  if (!isPathInside(basePath, torrentPath)) {
    throw new Error(
      'READY registry path is outside the configured torrent directory'
    );
  }

  // Un torrentName no vacío representa el directorio del contenido.
  // Eliminamos únicamente ese directorio, nunca la raíz compartida.
  if (entry.torrentName && entry.torrentName !== '.') {
    await fs.rm(torrentPath, {
      recursive: true,
      force: true,
    });

    return;
  }

  // Los torrents de un solo archivo pueden estar directamente
  // en el directorio compartido de descargas.
  if (!Array.isArray(entry.files)) return;

  for (const file of entry.files) {
    if (typeof file.name !== 'string' || !file.name) continue;

    const filePath = path.resolve(torrentPath, file.name);

    if (
      !isPathInside(torrentPath, filePath) ||
      filePath === torrentPath
    ) {
      throw new Error(`Invalid READY file path: ${file.name}`);
    }

    await fs.rm(filePath, {
      force: true,
    });
  }

  // Limpiar subdirectorios vacíos sin eliminar nunca la raíz compartida.
  async function pruneEmpty(directory) {
    if (
      !isPathInside(torrentPath, directory) ||
      directory === torrentPath
    ) {
      return;
    }

    let children;

    try {
      children = await fs.readdir(directory);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }

    for (const child of children) {
      const childPath = path.join(directory, child);
      const stats = await fs.stat(childPath);

      if (stats.isDirectory()) {
        await pruneEmpty(childPath);
      }
    }

    const remaining = await fs.readdir(directory);

    if (remaining.length === 0) {
      await fs.rmdir(directory);
    }
  }

  const directories = new Set(
    entry.files.map(file => {
      const filePath = path.resolve(torrentPath, file.name);
      return path.dirname(filePath);
    })
  );

  for (const directory of directories) {
    let current = directory;

    while (
      current !== torrentPath &&
      isPathInside(torrentPath, current)
    ) {
      await pruneEmpty(current);
      current = path.dirname(current);
    }
  }
}

async function runCleanup() {
  if (cleanupRunning) return;

  cleanupRunning = true;

  try {
    const registry = await downloadRegistry.readRegistry();
    const now = Date.now();
    const expirationMs = config.cache.cleanupHours * 60 * 60 * 1000;

    for (const [hash, entry] of Object.entries(registry)) {
      try {
        // Las descargas incompletas y los registros que nunca llegaron
        // a READY quedan intactos. No se consulta qBittorrent.
        if (entry.status !== 'ready') continue;

        if (!entry.torrentName && !Array.isArray(entry.files)) {
          continue;
        }

        const lastActivity = getLastActivity(entry);

        if (!lastActivity || now - lastActivity < expirationMs) {
          continue;
        }

        if (playbackRegistry.isActive(hash)) {
          console.log(`[Cleanup] Playback active, skipping: ${hash}`);
          continue;
        }

        const latestEntry = await downloadRegistry.get(hash);

        if (!latestEntry || latestEntry.status !== 'ready') {
          continue;
        }

        const latestActivity = getLastActivity(latestEntry);

        if (
          !latestActivity ||
          Date.now() - latestActivity < expirationMs
        ) {
          continue;
        }

        if (playbackRegistry.isActive(hash)) continue;

        console.log(`[Cleanup] Removing expired READY content: ${hash}`);

        await removeReadyContent(latestEntry);
        await downloadRegistry.remove(hash);

        console.log(`[Cleanup] Successfully removed: ${hash}`);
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
  if (cleanupTimer) return;

  console.log(
    `[Cleanup] Started. Expiration: ${config.cache.cleanupHours} hours.`
  );

  runCleanup();

  cleanupTimer = setInterval(runCleanup, CLEANUP_INTERVAL_MS);

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
}

module.exports = {
  start,
  runCleanup,
};
