
const fs = require('fs/promises');
const path = require('path');
const config = require('./config');

const registryPath = path.join(
  config.paths.data,
  'managed-torrents.json'
);

let writeQueue = Promise.resolve();

async function ensureRegistry() {
  await fs.mkdir(config.paths.data, { recursive: true });

  try {
    await fs.access(registryPath);
  } catch {
    await fs.writeFile(registryPath, '{}', 'utf8');
  }
}

async function readRegistry() {
  await ensureRegistry();

  const content = await fs.readFile(registryPath, 'utf8');

  try {
    const registry = JSON.parse(content);

    return registry && typeof registry === 'object'
      ? registry
      : {};
  } catch {
    throw new Error('The managed torrents registry contains invalid JSON');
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
}

function queueWrite(operation) {
  const result = writeQueue.then(operation);

  writeQueue = result.catch(() => {});

  return result;
}

async function get(hash) {
  if (!hash) return null;

  const registry = await readRegistry();

  return registry[hash.toLowerCase()] || null;
}

async function markAttempt(hash, details = {}) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  return queueWrite(async () => {
    const registry = await readRegistry();
    const now = new Date().toISOString();

    registry[normalizedHash] = {
      ...registry[normalizedHash],
      status: details.status || 'pending',
      lastAttemptAt: now,
      lastAccessAt: now,
      lastMessage: details.message || null,
    };

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function updateStatus(hash, status, message = null) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];

    if (!existing) {
      return null;
    }

    registry[normalizedHash] = {
      ...existing,
      status,
      lastMessage: message,
      updatedAt: new Date().toISOString(),
    };

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function markAccess(hash) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];

    // No registramos torrents que no administra nuestro addon.
    if (!existing) {
      return null;
    }

    registry[normalizedHash] = {
      ...existing,
      lastAccessAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function markCompleted(hash) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  return queueWrite(async () => {
    const registry = await readRegistry();
    const existing = registry[normalizedHash];

    if (!existing) {
      return null;
    }

    // No reiniciamos el contador en cada revisión.
    if (existing.completedAt) {
      return existing;
    }

    registry[normalizedHash] = {
      ...existing,
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await saveRegistry(registry);

    return registry[normalizedHash];
  });
}

async function remove(hash) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  return queueWrite(async () => {
    const registry = await readRegistry();

    if (!registry[normalizedHash]) {
      return false;
    }

    delete registry[normalizedHash];

    await saveRegistry(registry);

    return true;
  });
}

module.exports = {
  get,
  readRegistry,
  markAttempt,
  updateStatus,
  markAccess,
  markCompleted,
  remove,
};
