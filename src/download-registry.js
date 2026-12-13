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
    return registry && typeof registry === 'object' ? registry : {};
  } catch {
    throw new Error('The managed torrents registry contains invalid JSON');
  }
}

async function get(hash) {
  const registry = await readRegistry();
  return registry[hash.toLowerCase()] || null;
}

async function markAttempt(hash, details = {}) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  const operation = async () => {
    const registry = await readRegistry();

    registry[normalizedHash] = {
      ...registry[normalizedHash],
      status: details.status || 'pending',
      lastAttemptAt: new Date().toISOString(),
      lastMessage: details.message || null,
    };

    const temporaryPath = `${registryPath}.tmp`;

    await fs.writeFile(
      temporaryPath,
      JSON.stringify(registry, null, 2),
      'utf8'
    );

    await fs.rename(temporaryPath, registryPath);

    return registry[normalizedHash];
  };

  const result = writeQueue.then(operation);
  writeQueue = result.catch(() => {});

  return result;
}

async function updateStatus(hash, status, message = null) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const normalizedHash = hash.toLowerCase();

  const operation = async () => {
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

    const temporaryPath = `${registryPath}.tmp`;

    await fs.writeFile(
      temporaryPath,
      JSON.stringify(registry, null, 2),
      'utf8'
    );

    await fs.rename(temporaryPath, registryPath);

    return registry[normalizedHash];
  };

  const result = writeQueue.then(operation);
  writeQueue = result.catch(() => {});

  return result;
}

module.exports = {
  get,
  readRegistry,
  markAttempt,
  updateStatus,
};