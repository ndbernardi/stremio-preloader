
const axios = require('axios');
const fs = require('fs');
const fsPromises = require('fs/promises');
const path = require('path');

const config = require('../config');
const qbit = require('../qbit');
const downloadRegistry = require('../download-registry');
const playbackRegistry = require('../playback-registry');
const sortStreams = require('../services/stream-sorter');

const downloadLocks = new Map();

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
  return typeof hash === 'string' ? hash.trim().toLowerCase() : '';
}

function isValidHash(hash) {
  return /^[a-f0-9]{40}$/i.test(hash);
}

function isPathInside(parent, target) {
  const relative = path.relative(parent, target);
  return relative === '' || (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function classifyFile(name) {
  const extension = path.extname(name || '').toLowerCase();

  const videoExtensions = new Set([
    '.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v', '.mpg', '.mpeg',
    '.ts', '.m2ts', '.wmv', '.flv', '.3gp', '.ogv',
  ]);

  const subtitleExtensions = new Set([
    '.srt', '.ass', '.ssa', '.vtt', '.sub', '.idx', '.sup',
  ]);

  if (videoExtensions.has(extension)) return 'video';
  if (subtitleExtensions.has(extension)) return 'subtitle';

  return 'other';
}

function getReadyFilePath(entry, file) {
  if (
    !entry ||
    typeof entry.torrentName !== 'string' ||
    !file ||
    typeof file.name !== 'string'
  ) {
    return null;
  }

  const basePath = path.resolve(config.paths.torrents);
  const torrentPath = path.resolve(basePath, entry.torrentName || '.');
  const filePath = path.resolve(torrentPath, file.name);

  if (
    !isPathInside(basePath, torrentPath) ||
    !isPathInside(torrentPath, filePath)
  ) {
    return null;
  }

  return filePath;
}

function getReadyFile(entry, fileIdx) {
  if (!Array.isArray(entry?.files)) return null;

  let file = null;

  if (fileIdx !== undefined && fileIdx !== null && fileIdx !== '') {
    file = entry.files.find(
      item => Number(item.index) === Number(fileIdx)
    ) || null;
  } else {
    const videos = entry.files.filter(item => item.type === 'video');
    file = videos.length === 1 ? videos[0] : null;
  }

  return file?.type === 'video' ? file : null;
}

function getProxyBaseUrl() {
  const host = String(config.hostIp)
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

  return `http://${host}:${config.port}`;
}

function createPlayUrl(stream) {
  const payload = {
    infoHash: normalizeHash(stream.infoHash),
    fileIdx: stream.fileIdx ?? null,
    filename: stream.behaviorHints?.filename || null,
    sources: Array.isArray(stream.sources) ? stream.sources : [],
  };

  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');

  return `${getProxyBaseUrl()}/stremio/play?data=${encoded}`;
}

function buildMagnet(stream) {
  const hash = normalizeHash(stream.infoHash);

  if (!isValidHash(hash)) {
    throw new Error('Invalid torrent infoHash');
  }

  const magnet = new URL('magnet:?');
  magnet.searchParams.set('xt', `urn:btih:${hash}`);

  const filename = stream.filename;

  if (filename) {
    magnet.searchParams.set('dn', filename);
  }

  const trackers = (stream.sources || [])
    .filter(source => typeof source === 'string' && source.startsWith('tracker:'))
    .map(source => source.slice('tracker:'.length))
    .filter(Boolean);

  for (const tracker of trackers) {
    magnet.searchParams.append('tr', tracker);
  }

  return magnet.toString();
}

function isTorrentComplete(torrent) {
  const progress = Number(torrent?.progress);
  const amountLeft = Number(torrent?.amount_left);

  return Number.isFinite(progress) && progress >= 1 &&
    Number.isFinite(amountLeft) && amountLeft === 0;
}

function isTorrentError(torrent) {
  return ['error', 'missingfiles', 'unknown'].includes(
    String(torrent?.state || '').toLowerCase()
  );
}

function isTorrentDownloading(torrent) {
  return [
    'downloading',
    'forceddl',
    'stalleddl',
    'queueddl',
    'metadl',
    'forcedmetadl',
    'checkingdl',
    'allocating',
    'moving',
    'pauseddl',
    'stoppeddl',
  ].includes(String(torrent?.state || '').toLowerCase());
}

async function persistStatus(hash, status, message = null) {
  try {
    await downloadRegistry.updateStatus(hash, status, message);
  } catch (error) {
    console.error(
      `[Stremio] Could not persist status for ${hash}:`,
      error.message
    );
  }
}

// --------------------------------------------------
// READY PROCESS
// --------------------------------------------------

/**
 * Construye el inventario local una sola vez al completar el torrent.
 * Los nombres guardados son relativos a torrentName, no rutas absolutas.
 */
async function buildReadyMetadata(torrent) {
  if (!torrent?.save_path || !torrent?.hash) {
    throw new Error('qBittorrent torrent metadata is incomplete');
  }

  const savePath = path.resolve(torrent.save_path);

  const contentPath = path.resolve(
    torrent.content_path || path.join(savePath, torrent.name || '')
  );

  const basePath = path.resolve(config.paths.torrents);

  if (!isPathInside(basePath, contentPath)) {
    throw new Error(
      `Torrent content path is outside the configured download directory: ${contentPath}`
    );
  }

  let contentStats;

  try {
    contentStats = await fsPromises.stat(contentPath);
  } catch (error) {
    throw new Error(`Torrent content path is unavailable: ${error.message}`);
  }

  const contentIsDirectory = contentStats.isDirectory();
  const contentRoot = contentIsDirectory ? contentPath : path.dirname(contentPath);

  const torrentName = path.relative(basePath, contentRoot)
    .split(path.sep)
    .join('/');

  const qbitFiles = await qbit.getTorrentFiles(torrent.hash);

  if (!Array.isArray(qbitFiles) || qbitFiles.length === 0) {
    throw new Error('qBittorrent returned an empty or invalid file list');
  }

  const files = qbitFiles.map(file => {
    if (
      !Number.isInteger(Number(file.index)) ||
      typeof file.name !== 'string' ||
      !file.name
    ) {
      throw new Error(
        'qBittorrent returned a file without a valid index or name'
      );
    }

    // qBittorrent normalmente devuelve rutas relativas a save_path.
    // También aceptamos rutas relativas a contentRoot.
    const fromSavePath = path.resolve(savePath, file.name);

    let relativeName;

    if (isPathInside(contentRoot, fromSavePath)) {
      relativeName = path.relative(contentRoot, fromSavePath);
    } else {
      const fromContentRoot = path.resolve(contentRoot, file.name);

      if (!isPathInside(contentRoot, fromContentRoot)) {
        throw new Error(
          `Torrent file path escapes its content directory: ${file.name}`
        );
      }

      relativeName = path.relative(contentRoot, fromContentRoot);
    }

    if (
      !relativeName ||
      relativeName === '.' ||
      path.isAbsolute(relativeName)
    ) {
      throw new Error(`Invalid relative torrent file path: ${file.name}`);
    }

    return {
      index: Number(file.index),
      name: relativeName.split(path.sep).join('/'),
      type: classifyFile(relativeName),
    };
  });

  if (!files.some(file => file.type === 'video')) {
    throw new Error('Completed torrent contains no recognized video files');
  }

  return {
    torrentName,
    files,
  };
}

async function persistReady(hash, torrent) {
  const metadata = await buildReadyMetadata(torrent);

  const entry = await downloadRegistry.markCompleted(hash, metadata);

  if (!entry || entry.status !== 'ready') {
    throw new Error(
      'Could not persist the completed torrent in the download registry'
    );
  }

  console.log(
    `[Stremio] Ready registry created: ${hash} (${metadata.files.length} files)`
  );

  return entry;
}

// --------------------------------------------------
// ETA
// --------------------------------------------------

function formatEta(eta) {
  const seconds = Number(eta);

  if (
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    seconds >= 8640000
  ) {
    return null;
  }

  const totalMinutes = Math.ceil(seconds / 60);

  if (totalMinutes < 60) {
    return `${totalMinutes} min restantes`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return minutes === 0
    ? `${hours} h restantes`
    : `${hours} h ${minutes} min restantes`;
}

// --------------------------------------------------
// STATUS
// --------------------------------------------------

function getStoredStatus(entry) {
  switch (entry?.status) {
    case 'pending':
      return 'PENDIENTE';

    case 'downloading':
      return 'EN DESCARGA';

    case 'ready':
      return 'LISTO';

    case 'error':
      return 'ERROR';

    default:
      return 'PRE-DESCARGAR';
  }
}

async function getTorrentStatus(hash, torrent, entry, qbitAvailable) {
  // READY es definitivo. Nunca volvemos a consultar qBittorrent.
  if (entry?.status === 'ready') {
    return {
      status: 'LISTO',
      eta: null,
    };
  }

  if (!qbitAvailable) {
    return {
      status: getStoredStatus(entry),
      eta: null,
    };
  }

  if (!torrent) {
    if (entry?.status === 'downloading') {
      await persistStatus(
        hash,
        'error',
        'Torrent is no longer present in qBittorrent'
      );

      return {
        status: 'ERROR',
        eta: null,
      };
    }

    if (entry?.status === 'error') {
      return {
        status: 'ERROR',
        eta: null,
      };
    }

    return {
      status: entry ? 'PENDIENTE' : 'PRE-DESCARGAR',
      eta: null,
    };
  }

  if (isTorrentError(torrent)) {
    await persistStatus(
      hash,
      'error',
      `qBittorrent reported state: ${torrent.state}`
    );

    return {
      status: 'ERROR',
      eta: null,
    };
  }

  if (isTorrentComplete(torrent)) {
    try {
      await persistReady(hash, torrent);

      return {
        status: 'LISTO',
        eta: null,
      };
    } catch (error) {
      await persistStatus(
        hash,
        'error',
        `Could not create ready registry: ${error.message}`
      );

      console.error(
        `[Stremio] Ready process failed for ${hash}:`,
        error.message
      );

      return {
        status: 'ERROR',
        eta: null,
      };
    }
  }

  if (isTorrentDownloading(torrent)) {
    if (entry?.status !== 'error') {
      await persistStatus(hash, 'downloading');
    }

    return {
      status: entry?.status === 'error' ? 'ERROR' : 'EN DESCARGA',
      eta: entry?.status === 'error' ? null : formatEta(torrent.eta),
    };
  }

  await persistStatus(
    hash,
    'error',
    `Unrecognized or inconsistent qBittorrent state: ${torrent.state}`
  );

  return {
    status: 'ERROR',
    eta: null,
  };
}

async function decorateStream(stream, torrent, entry, qbitAvailable) {
  const hash = normalizeHash(stream.infoHash);

  const { status, eta } = await getTorrentStatus(
    hash,
    torrent,
    entry,
    qbitAvailable
  );

  const statusLabel = eta
    ? `[${status} - ${eta}]`
    : `[${status}]`;

  const decorated = {
    ...stream,
    title: `${statusLabel} ${getStreamTitle(stream)}`,
  };

  if (isValidHash(hash)) {
    decorated.url = createPlayUrl(stream);
  }

  return decorated;
}

// --------------------------------------------------
// DOWNLOAD
// --------------------------------------------------

async function performDownload(stream, hash) {
  await downloadRegistry.markAttempt(hash, {
    status: 'pending',
    message: 'Download requested from Stremio',
  });

  try {
    const torrent = await qbit.getTorrentByHash(hash);

    if (!torrent) {
      const magnet = buildMagnet(stream);

      console.log(`[Stremio] Adding torrent ${hash}`);

      const result = await qbit.addMagnet(magnet);

      if (
        typeof result === 'string' &&
        result.trim().toLowerCase() === 'fails.'
      ) {
        throw new Error('qBittorrent rejected the torrent');
      }

      await downloadRegistry.markStarted(hash);

      return true;
    }

    if (isTorrentError(torrent)) {
      await persistStatus(
        hash,
        'error',
        `qBittorrent reported state: ${torrent.state}`
      );

      return false;
    }

    const state = String(torrent.state || '').toLowerCase();

    if (['pauseddl', 'stoppeddl'].includes(state)) {
      console.log(
        `[Stremio] Resuming torrent ${hash} (qBittorrent ID: ${torrent.hash})`
      );

      await qbit.resumeTorrent(torrent.hash);
    }

    if (isTorrentComplete(torrent)) {
      await persistReady(hash, torrent);
    } else if (isTorrentDownloading(torrent)) {
      await downloadRegistry.markStarted(hash);
    } else {
      await persistStatus(
        hash,
        'error',
        `Unrecognized qBittorrent state: ${torrent.state}`
      );

      return false;
    }

    return true;
  } catch (error) {
    console.error(
      `[Stremio] Download operation failed for ${hash}:`,
      error.message
    );

    throw error;
  }
}

async function startDownload(stream) {
  const hash = normalizeHash(stream.infoHash);

  if (!isValidHash(hash)) {
    throw new Error('Invalid torrent infoHash');
  }

  const existingOperation = downloadLocks.get(hash);

  if (existingOperation) {
    console.log(`[Stremio] Reusing download operation: ${hash}`);
    return existingOperation;
  }

  const operation = performDownload(stream, hash);

  downloadLocks.set(hash, operation);

  try {
    return await operation;
  } finally {
    if (downloadLocks.get(hash) === operation) {
      downloadLocks.delete(hash);
    }
  }
}

// --------------------------------------------------
// STREAM RESPONSE
// --------------------------------------------------

function getContentType(filename) {
  const extension = path.extname(filename || '').toLowerCase();

  const types = {
    '.mkv': 'video/x-matroska',
    '.mp4': 'video/mp4',
    '.avi': 'video/x-msvideo',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.m4v': 'video/x-m4v',
  };

  return types[extension] || 'application/octet-stream';
}

async function serveLocalFile(req, res, filePath, file) {
  let stats;

  try {
    stats = await fsPromises.stat(filePath);
  } catch (error) {
    console.error('[Stremio] File access failed:', error.message);
    return res.status(404).send('Local video file is unavailable');
  }

  // qBittorrent ya confirmó la finalización al generar READY.
  // Playback valida existencia y tipo, no compara tamaños.
  if (!stats.isFile()) {
    return res.status(404).send('Local video file is unavailable');
  }

  const fileSize = stats.size;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', getContentType(file.name));
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', fileSize);
    return res.status(200).end();
  }

  const range = req.headers.range;

  if (!range) {
    res.setHeader('Content-Length', fileSize);

    const readStream = fs.createReadStream(filePath);

    readStream.on('error', error => {
      console.error('[Stremio] Local file read failed:', error.message);

      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.destroy(error);
      }
    });

    return readStream.pipe(res);
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);

  if (!match || (!match[1] && !match[2])) {
    res.setHeader('Content-Range', `bytes */${fileSize}`);
    return res.status(416).end();
  }

  let start;
  let end;

  if (match[1] === '') {
    const suffixLength = Number(match[2]);

    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      return res.status(416).end();
    }

    start = Math.max(fileSize - suffixLength, 0);
    end = fileSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? fileSize - 1 : Number(match[2]);
  }

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= fileSize ||
    end < start
  ) {
    res.setHeader('Content-Range', `bytes */${fileSize}`);
    return res.status(416).end();
  }

  end = Math.min(end, fileSize - 1);

  res.status(206);

  res.setHeader(
    'Content-Range',
    `bytes ${start}-${end}/${fileSize}`
  );

  res.setHeader('Content-Length', end - start + 1);

  const readStream = fs.createReadStream(filePath, {
    start,
    end,
  });

  readStream.on('error', error => {
    console.error('[Stremio] Local file read failed:', error.message);

    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.destroy(error);
    }
  });

  return readStream.pipe(res);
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

    let response;

    try {
      response = await axios.get(torrentioEndpoint, {
        timeout: 30000,
      });
    } catch (error) {
      console.error(
        `[Stremio] Torrentio request failed for ${type}/${id}:`,
        error.message
      );

      return res.status(502).json({
        streams: [],
        error: 'Torrentio is unavailable',
      });
    }

    const torrentioStreams = Array.isArray(response.data?.streams)
      ? response.data.streams
      : [];

    let registry;

    try {
      registry = await downloadRegistry.readRegistry();
    } catch (error) {
      console.error('[Stremio] Registry read failed:', error.message);

      return res.status(503).json({
        streams: [],
        error: 'Download registry is unavailable',
      });
    }

    // Si todos los torrents ya están READY, no consultamos qBittorrent.
    const needsQbit = torrentioStreams.some(stream => {
      const hash = normalizeHash(stream.infoHash);

      return isValidHash(hash) && registry[hash]?.status !== 'ready';
    });

    let torrents = [];

    if (needsQbit) {
      try {
        torrents = await qbit.getTorrents();

        if (!Array.isArray(torrents)) {
          throw new Error('Invalid torrent list response');
        }
      } catch (error) {
        console.error(
          '[Stremio] qBittorrent connection/authentication failed:',
          error.message
        );

        return res.status(503).json({
          streams: [],
          error: 'qBittorrent is unavailable',
        });
      }
    }

    const processedStreams = await Promise.all(
      torrentioStreams.map(async stream => {
        const hash = normalizeHash(stream.infoHash);

        if (!isValidHash(hash)) {
          return decorateStream(stream, null, null, true);
        }

        const entry = registry[hash] || null;

        if (entry?.status === 'ready') {
          return decorateStream(stream, null, entry, false);
        }

        const torrent = qbit.findTorrentByHash(torrents, hash);

        return decorateStream(stream, torrent, entry, true);
      })
    );

    const sortedStreams = sortStreams(processedStreams);

    console.log(
      `[Stremio] Returned ${sortedStreams.length} streams for ${id}`
    );

    return res.json({
      streams: sortedStreams,
    });
  } catch (error) {
    console.error('[Stremio] Stream request failed:', error.message);

    return res.status(502).json({
      streams: [],
      error: 'Unable to retrieve streams',
    });
  }
}

// --------------------------------------------------
// GET /stremio/play
// --------------------------------------------------

async function play(req, res) {
  let releasePlayback = null;

  try {
    const encoded = req.query.data;

    if (!encoded || typeof encoded !== 'string') {
      return res.status(400).send('Missing stream data');
    }

    let stream;

    try {
      stream = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      );
    } catch {
      return res.status(400).send('Invalid stream data');
    }

    const hash = normalizeHash(stream.infoHash);

    if (!isValidHash(hash)) {
      return res.status(400).send('Invalid torrent infoHash');
    }

    console.log(`[Stremio] Play request: ${hash}`);

    releasePlayback = playbackRegistry.begin(hash);

    res.once('finish', releasePlayback);
    res.once('close', releasePlayback);

    let entry = await downloadRegistry.get(hash);

    if (entry) {
      try {
        await downloadRegistry.markAccess(hash);
        entry = await downloadRegistry.get(hash);
      } catch (error) {
        console.error(
          `[Stremio] Could not update playback activity for ${hash}:`,
          error.message
        );
      }
    }

    // READY es autosuficiente: registry + filesystem.
    // No se realizan llamadas a qBittorrent.
    if (entry?.status === 'ready') {
      const file = getReadyFile(entry, stream.fileIdx);
      const filePath = file ? getReadyFilePath(entry, file) : null;

      if (!file || !filePath) {
        await persistStatus(
          hash,
          'error',
          'READY registry does not contain a valid selected video path'
        );

        return res.status(409).send('The ready torrent registry is invalid');
      }

      try {
        const stats = await fsPromises.stat(filePath);

        if (!stats.isFile()) {
          throw new Error('Selected path is not a file');
        }
      } catch (error) {
        await persistStatus(
          hash,
          'error',
          `READY file is missing or inaccessible: ${error.message}`
        );

        console.error(
          `[Stremio] READY file validation failed for ${hash}:`,
          error.message
        );

        return res.status(404).send(
          'The ready video file is missing or inaccessible'
        );
      }

      console.log(`[Stremio] Serving READY local file: ${file.name}`);

      return serveLocalFile(req, res, filePath, file);
    }

    if (entry?.status === 'error') {
      return res.status(409).send(
        'This torrent is marked as ERROR in the local registry'
      );
    }

    // Solamente los torrents que todavía no llegaron a READY
    // pueden utilizar qBittorrent.
    const torrent = await qbit.getTorrentByHash(hash);

    if (torrent && isTorrentError(torrent)) {
      await persistStatus(
        hash,
        'error',
        `qBittorrent reported state: ${torrent.state}`
      );

      return res.status(409).send('qBittorrent reported a torrent error');
    }

    if (torrent && isTorrentComplete(torrent)) {
      try {
        await persistReady(hash, torrent);
      } catch (error) {
        await persistStatus(
          hash,
          'error',
          `Could not create ready registry: ${error.message}`
        );

        console.error(
          `[Stremio] READY process failed for ${hash}:`,
          error.message
        );

        return res.status(503).send(
          'The completed torrent could not be registered locally'
        );
      }

      const readyEntry = await downloadRegistry.get(hash);
      const file = getReadyFile(readyEntry, stream.fileIdx);
      const filePath = file ? getReadyFilePath(readyEntry, file) : null;

      if (!file || !filePath) {
        await persistStatus(
          hash,
          'error',
          'READY registry does not contain a valid selected video path'
        );

        return res.status(409).send('The ready torrent registry is invalid');
      }

      try {
        const stats = await fsPromises.stat(filePath);

        if (!stats.isFile()) {
          throw new Error('Selected path is not a file');
        }
      } catch (error) {
        await persistStatus(
          hash,
          'error',
          `READY file is missing or inaccessible: ${error.message}`
        );

        return res.status(404).send(
          'The ready video file is missing or inaccessible'
        );
      }

      console.log(`[Stremio] Serving newly READY local file: ${file.name}`);

      return serveLocalFile(req, res, filePath, file);
    }

    await startDownload(stream);

    console.log(
      `[Stremio] Download started or already active: ${hash}`
    );

    return res
      .status(202)
      .type('text/plain')
      .send(
        'Download started. The video will be available when the download is complete.'
      );
  } catch (error) {
    console.error('[Stremio] Play request failed:', error.message);

    return res.status(503).type('text/plain').send(
      'Unable to process the playback request. The current download status has been preserved.'
    );
  } finally {
    if (
      releasePlayback &&
      !res.headersSent &&
      !res.writableEnded
    ) {
      releasePlayback();
    }
  }
}

module.exports = {
  manifest,
  streams,
  play,
};
