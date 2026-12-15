

const fs = require('fs/promises');
const path = require('path');
const config = require('./config');

const registryPath = path.join(config.paths.data, 'managed-torrents.json');

let writeQueue = Promise.resolve();
let registryCache = {};

const STATUS_RANK = {
  pending: 0,
  downloading: 1,
  ready: 2,
  error: 3,
};

async function ensureRegistry() {
  await fs.mkdir(config.paths.data, { recursive: true });

  try {
    await fs.access(registryPath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.writeFile(registryPath, '{}', 'utf8');
  }
}

async function readRegistry() {
  await ensureRegistry();

  try {
    const content = await fs.readFile(registryPath, 'utf8');
    const registry = JSON.parse(content);

    if (
      !registry ||
      typeof registry !== 'object' ||
      Array.isArray(registry)
    ) {
      throw new Error('Invalid registry structure');
    }

    registryCache = registry;

    return registry;
  } catch (error) {
    if (error instanceof SyntaxError) {
      console.error(
        '[DownloadRegistry] Invalid JSON. Keeping last known in-memory registry.'
      );

      return registryCache;
    }

    throw error;
  }
}

async function saveRegistry(registry) {
  const temporaryPath = `${registryPath}.tmp`;

  await fs.writeFile(
    temporaryPath,
    JSON.stringify(registry, null, 2),
    'utf8'
  );

  await fs.rename(temporaryPath, registryPath);

  registryCache = registry;
}

function queueWrite(operation) {
  const result = writeQueue.then(operation);

  writeQueue = result.catch(() => {});

  return result;
}

function normalizeHash(hash) {
  return typeof hash === 'string' ? hash.trim().toLowerCase() : '';
}

function canTransition(currentStatus, nextStatus) {
  if (!currentStatus) return true;

  const currentRank = STATUS_RANK[currentStatus];
  const nextRank = STATUS_RANK[nextStatus];

  if (
    currentRank === undefined ||
    nextRank === undefined ||
    nextRank < currentRank
  ) {
    return false;
  }

  // Nunca permitimos retroceder desde ERROR.
  if (currentStatus === 'error') {
    return false;
  }

  return true;
}

async function get(hash) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash) return null;

  const registry = await readRegistry();

  return registry[normalizedHash] || null;
}

async function markAttempt(hash, details = {}) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash) {
    throw new Error('Torrent hash is required');
  }

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];
    const now = new Date().toISOString();

    if (existing) {
      // Un registro READY o ERROR no se modifica desde el flujo de descarga.
      if (existing.status === 'ready' || existing.status === 'error') {
        return existing;
      }

      registry[normalizedHash] = {
        ...existing,
        lastAttemptAt: now,
        lastAccessAt: now,
        updatedAt: now,
      };
    } else {
      registry[normalizedHash] = {
        status: 'pending',
        lastAttemptAt: now,
        lastAccessAt: now,
        lastMessage: details.message || null,
        updatedAt: now,
      };
    }

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function updateStatus(hash, status, message = null) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash) {
    throw new Error('Torrent hash is required');
  }

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];

    if (!existing) return null;

    if (!canTransition(existing.status, status)) {
      return existing;
    }

    const now = new Date().toISOString();

    const updated = {
      ...existing,
      status,
      updatedAt: now,
    };

    if (status === 'ready') {
      delete updated.lastMessage;
      updated.completedAt = existing.completedAt || now;
    } else {
      updated.lastMessage = message;
    }

    registry[normalizedHash] = updated;

    await saveRegistry(registry);

    return updated;
  });
}

async function markStarted(hash) {
  return updateStatus(
    hash,
    'downloading',
    'Download accepted by qBittorrent'
  );
}

async function markAccess(hash) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash) {
    throw new Error('Torrent hash is required');
  }

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];

    if (!existing) return null;

    const now = new Date().toISOString();

    registry[normalizedHash] = {
      ...existing,
      lastAccessAt: now,
      updatedAt: now,
    };

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function markCompleted(hash, metadata) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash) {
    throw new Error('Torrent hash is required');
  }

  if (
    !metadata ||
    typeof metadata.torrentName !== 'string' ||
    !Array.isArray(metadata.files) ||
    metadata.files.length === 0
  ) {
    throw new Error(
      'Complete torrent metadata is required before marking READY'
    );
  }

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];

    // No recuperamos automáticamente registros marcados como ERROR.
    if (existing?.status === 'error') {
      return existing;
    }

    const now = new Date().toISOString();

    registry[normalizedHash] = {
      ...(existing || {}),
      status: 'ready',
      torrentName: metadata.torrentName,
      files: metadata.files,
      lastAttemptAt: existing?.lastAttemptAt || now,
      lastAccessAt: existing?.lastAccessAt || now,
      completedAt: existing?.completedAt || now,
      updatedAt: now,
    };

    delete registry[normalizedHash].lastMessage;

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function remove(hash) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash) {
    throw new Error('Torrent hash is required');
  }

  return queueWrite(async () => {
    const registry = await readRegistry();

    if (!registry[normalizedHash]) return false;

    delete registry[normalizedHash];

    await saveRegistry(registry);

    return true;
  });
}

module.exports = {
  get,
  readRegistry,
  markAttempt,
  markStarted,
  updateStatus,
  markAccess,
  markCompleted,
  remove,
};
