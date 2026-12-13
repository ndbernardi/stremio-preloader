const axios = require('axios');
const fs = require('fs/promises');
const path = require('path');

const config = require('../config');
const qbit = require('../qbit');
const downloadRegistry = require('../download-registry');

// --------------------------------------------------
// MANIFEST
// --------------------------------------------------

function manifest(req, res) {
  res.json({
    id: 'com.dbcraft.stremio-preloader',
    version: '1.0.0',
    name: 'DBCraft Stremio Preloader',
    description: 'Torrentio streams with local torrent preloading',
    resources: ['stream'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
  });
}

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function getStreamTitle(stream) {
  return stream.title || stream.name || 'Torrent';
}

function normalizeHash(hash) {
  return typeof hash === 'string' ? hash.toLowerCase() : '';
}

function getStreamFile(files, fileIdx) {
  if (!Array.isArray(files) || files.length === 0) {
    return null;
  }

  if (fileIdx !== undefined && fileIdx !== null && fileIdx !== '') {
    return files.find(file => file.index === Number(fileIdx)) || null;
  }

  return files.length === 1 ? files[0] : null;
}

async function isFileAvailable(torrent, file) {
  if (!torrent || !file || Number(file.progress) < 1) {
    return false;
  }

  if (!torrent.save_path || !file.name) {
    return false;
  }

  const savePath = path.resolve(torrent.save_path);
  const filePath = path.resolve(savePath, file.name);
  const relativePath = path.relative(savePath, filePath);

  if (
    relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    return false;
  }

  try {
    const stats = await fs.stat(filePath);

    return stats.isFile() && stats.size === Number(file.size);
  } catch {
    return false;
  }
}

// --------------------------------------------------
// STATUS
// --------------------------------------------------

async function getTorrentStatus(stream, torrent, managed, files) {
  const hash = normalizeHash(stream.infoHash);

  if (torrent) {
    const file = getStreamFile(files, stream.fileIdx);

    if (await isFileAvailable(torrent, file)) {
      return 'LISTO EN DISCO';
    }
  }

  if (!managed) {
    return 'PRE-DESCARGAR';
  }

  if (!torrent) {
    return 'PENDIENTE';
  }

  const state = String(torrent.state || '').toLowerCase();
  const downloadSpeed = Number(torrent.dlspeed) || 0;

  const errorStates = [
    'error',
    'missingfiles',
    'unknown',
  ];

  if (errorStates.includes(state)) {
    return 'ERROR';
  }

  const activeStates = [
    'downloading',
    'forceddl',
  ];

  if (activeStates.includes(state) && downloadSpeed > 0) {
    return 'EN DESCARGA';
  }

  return 'PENDIENTE';
}

async function decorateStream(stream, torrent, managed, files) {
  const status = await getTorrentStatus(
    stream,
    torrent,
    managed,
    files
  );

  return {
    ...stream,
    title: `[${status}] ${getStreamTitle(stream)}`,
  };
}

// --------------------------------------------------
// GET /stremio/stream/:type/:id.json
// --------------------------------------------------

async function streams(req, res) {
  try {
    const { type, id } = req.params;

    if (!['movie', 'series'].includes(type)) {
      return res.status(400).json({
        streams: [],
        error: 'Unsupported content type',
      });
    }

    if (!id) {
      return res.status(400).json({
        streams: [],
        error: 'Content ID is required',
      });
    }

    const torrentioEndpoint =
      `${config.torrentioUrl}/stream/${type}/${encodeURIComponent(id)}.json`;

    console.log(`[Stremio] Requesting Torrentio: ${type}/${id}`);

    const response = await axios.get(torrentioEndpoint, {
      timeout: 30000,
    });

    const torrentioStreams = response.data?.streams || [];

    const torrents = await qbit.getTorrents();

    const torrentsByHash = new Map(
      torrents.map(torrent => [
        normalizeHash(torrent.hash),
        torrent,
      ])
    );

    const registry = await downloadRegistry.readRegistry();

    // Consultar los archivos de cada torrent una sola vez.
    const filesCache = new Map();

    const processedStreams = await Promise.all(
      torrentioStreams.map(async stream => {
        const hash = normalizeHash(stream.infoHash);

        if (!hash) {
          return decorateStream(stream, null, false, null);
        }

        const torrent = torrentsByHash.get(hash) || null;
        const managed = Boolean(registry[hash]);

        let files = null;

        if (torrent) {
          try {
            if (!filesCache.has(hash)) {
              filesCache.set(hash, qbit.getTorrentFiles(hash));
            }

            files = await filesCache.get(hash);
          } catch (error) {
            console.error(
              `[Stremio] Could not retrieve files for ${hash}:`,
              error.message
            );
          }
        }

        return decorateStream(stream, torrent, managed, files);
      })
    );

    console.log(
      `[Stremio] Returned ${processedStreams.length} streams for ${id}`
    );

    res.json({
      streams: processedStreams,
    });
  } catch (error) {
    console.error('[Stremio] Stream request failed:', error.message);

    res.status(502).json({
      streams: [],
      error: 'Unable to retrieve streams',
      message: error.message,
    });
  }
}

module.exports = {
  manifest,
  streams,
};