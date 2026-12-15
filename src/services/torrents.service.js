const qbit = require('../repositories/qbittorrent.repository');

function extractInfoHash(magnet) {
  try {
    const url = new URL(magnet);

    if (url.protocol !== 'magnet:') return null;

    const xt = url.searchParams.getAll('xt')
      .find(value => value.toLowerCase().startsWith('urn:btih:'));

    if (!xt) return null;

    const hash = xt.substring('urn:btih:'.length);

    if (/^[a-fA-F0-9]{40}$/.test(hash)) {
      return hash.toLowerCase();
    }

    if (/^[A-Z2-7]{32}$/i.test(hash)) {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      let bits = '';

      for (const char of hash.toUpperCase()) {
        const value = alphabet.indexOf(char);
        if (value === -1) return null;

        bits += value.toString(2).padStart(5, '0');
      }

      let hex = '';

      for (let i = 0; i + 8 <= bits.length; i += 8) {
        hex += parseInt(bits.substring(i, i + 8), 2)
          .toString(16)
          .padStart(2, '0');
      }

      return hex.length === 40 ? hex : null;
    }

    return null;
  } catch {
    return null;
  }
}

async function list() {
  return qbit.getTorrents();
}

async function getByHash(hash) {
  return qbit.getTorrentByHash(hash);
}

async function add(magnet) {
  if (typeof magnet !== 'string' || !magnet.trim()) {
    return {
      status: 'invalid_request',
      message: 'A magnet link is required',
      statusCode: 400,
    };
  }

  const normalizedMagnet = magnet.trim();
  const infoHash = extractInfoHash(normalizedMagnet);

  if (!infoHash) {
    return {
      status: 'invalid_magnet',
      message: 'A valid BitTorrent v1 infoHash is required',
      statusCode: 400,
    };
  }

  const existing = await qbit.getTorrentByHash(infoHash);

  if (existing) {
    return {
      status: 'already_exists',
      hash: existing.hash,
      name: existing.name,
      progress: existing.progress,
      state: existing.state,
    };
  }

  const result = await qbit.addMagnet(normalizedMagnet);

  if (typeof result === 'string' && result.trim() === 'Fails.') {
    throw new Error('qBittorrent rejected the magnet');
  }

  return {
    status: 'added',
    hash: infoHash,
    message: 'Torrent submitted to qBittorrent',
    statusCode: 202,
  };
}

module.exports = {
  list,
  getByHash,
  add,
};
