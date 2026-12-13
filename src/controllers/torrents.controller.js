const qbit = require('../qbit');

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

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

// --------------------------------------------------
// GET /torrents
// --------------------------------------------------

async function list(req, res) {
  try {
    const torrents = await qbit.getTorrents();

    res.json({
      status: 'ok',
      count: torrents.length,
      torrents,
    });
  } catch (error) {
    console.error('[Torrents] List failed:', error.message);

    res.status(502).json({
      status: 'error',
      message: error.message,
    });
  }
}

// --------------------------------------------------
// GET /torrents/:hash
// --------------------------------------------------

async function getByHash(req, res) {
  try {
    const torrent = await qbit.getTorrentByHash(req.params.hash);

    if (!torrent) {
      return res.status(404).json({
        status: 'not_found',
        hash: req.params.hash,
      });
    }

    res.json({
      status: 'ok',
      torrent,
    });
  } catch (error) {
    console.error('[Torrents] Lookup failed:', error.message);

    res.status(502).json({
      status: 'error',
      message: error.message,
    });
  }
}

// --------------------------------------------------
// POST /torrents
// --------------------------------------------------

async function add(req, res) {
  try {
    const { magnet } = req.body || {};

    if (typeof magnet !== 'string' || !magnet.trim()) {
      return res.status(400).json({
        status: 'invalid_request',
        message: 'A magnet link is required',
      });
    }

    const normalizedMagnet = magnet.trim();
    const infoHash = extractInfoHash(normalizedMagnet);

    if (!infoHash) {
      return res.status(400).json({
        status: 'invalid_magnet',
        message: 'A valid BitTorrent v1 infoHash is required',
      });
    }

    const existing = await qbit.getTorrentByHash(infoHash);

    if (existing) {
      return res.json({
        status: 'already_exists',
        hash: existing.hash,
        name: existing.name,
        progress: existing.progress,
        state: existing.state,
      });
    }

    const result = await qbit.addMagnet(normalizedMagnet);

    if (typeof result === 'string' && result.trim() === 'Fails.') {
      throw new Error('qBittorrent rejected the magnet');
    }

    console.log(`[Torrents] Magnet accepted: ${infoHash}`);

    res.status(202).json({
      status: 'added',
      hash: infoHash,
      message: 'Torrent submitted to qBittorrent',
    });
  } catch (error) {
    console.error('[Torrents] Add failed:', error.message);

    res.status(502).json({
      status: 'error',
      message: error.message,
    });
  }
}

module.exports = {
  list,
  getByHash,
  add,
};
