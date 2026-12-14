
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
  return typeof hash === 'string'
    ? hash.trim().toLowerCase()
    : '';
}

function isValidHash(hash) {
  return /^[a-f0-9]{40}$/i.test(hash);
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

function getFilePath(torrent, file) {
  if (!torrent || !file || !torrent.save_path || !file.name) {
    return null;
  }

  const savePath = path.resolve(torrent.save_path);
  const filePath = path.resolve(savePath, file.name);
  const relativePath = path.relative(savePath, filePath);

  if (
    relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    return null;
  }

  return filePath;
}

async function isFileAvailable(torrent, file) {
  if (
    !torrent ||
    !file ||
    Number(file.progress) < 1
  ) {
    return false;
  }

  const filePath = getFilePath(torrent, file);

  if (!filePath) {
    return false;
  }

  try {
    const stats = await fsPromises.stat(filePath);

    return (
      stats.isFile() &&
      stats.size === Number(file.size)
    );
  } catch {
    return false;
  }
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
    sources: Array.isArray(stream.sources)
      ? stream.sources
      : [],
  };

  const encoded = Buffer
    .from(JSON.stringify(payload))
    .toString('base64url');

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
    .filter(source => typeof source === 'string')
    .filter(source => source.startsWith('tracker:'))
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

  return (
    Number.isFinite(progress) &&
    progress >= 1 &&
    Number.isFinite(amountLeft) &&
    amountLeft === 0
  );
}

function isTorrentError(torrent) {
  const state = String(torrent?.state || '').toLowerCase();

  return [
    'error',
    'missingfiles',
    'unknown',
  ].includes(state);
}

function isTorrentDownloading(torrent) {
  const state = String(torrent?.state || '').toLowerCase();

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
  ].includes(state);
}

async function persistStatus(hash, status, message = null) {
  try {
    await downloadRegistry.updateStatus(
      hash,
      status,
      message
    );
  } catch (error) {
    // Un fallo del registro no modifica el estado del torrent.
    console.error(
      `[Stremio] Could not persist status for ${hash}:`,
      error.message
    );
  }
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

  if (minutes === 0) {
    return `${hours} h restantes`;
  }

  return `${hours} h ${minutes} min restantes`;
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

async function getTorrentStatus(
  hash,
  torrent,
  entry,
  qbitAvailable
) {
  // Si la API no respondió, conservamos el último estado conocido.
  // Una consulta fallida nunca genera PENDIENTE ni ERROR.
  if (!qbitAvailable) {
    return {
      status: getStoredStatus(entry),
      eta: null,
    };
  }

  // qBittorrent respondió correctamente, pero el torrent no existe.
  if (!torrent) {
    if (
      entry?.status === 'downloading' ||
      entry?.status === 'ready'
    ) {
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

  // La información de qBittorrent es la autoridad para determinar
  // si la descarga terminó. No se consulta ninguna carpeta aquí.
  if (isTorrentComplete(torrent)) {
    try {
      await downloadRegistry.markCompleted(hash);
    } catch (error) {
      console.error(
        `[Stremio] Could not persist completion for ${hash}:`,
        error.message
      );
    }

    return {
      status: 'LISTO',
      eta: null,
    };
  }

  if (isTorrentDownloading(torrent)) {
    // Una descarga marcada como lista no puede retroceder.
    if (entry?.status === 'ready') {
      await persistStatus(
        hash,
        'error',
        'qBittorrent returned an inconsistent state after completion'
      );

      return {
        status: 'ERROR',
        eta: null,
      };
    }

    if (entry?.status !== 'error') {
      await persistStatus(hash, 'downloading');
    }

    return {
      status: entry?.status === 'error'
        ? 'ERROR'
        : 'EN DESCARGA',
      eta: entry?.status === 'error'
        ? null
        : formatEta(torrent.eta),
    };
  }

  // Un estado desconocido o contradictorio de qBittorrent
  // se considera una inconsistencia externa.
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

async function decorateStream(
  stream,
  torrent,
  entry,
  qbitAvailable
) {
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
        throw new Error(
          'qBittorrent rejected the torrent'
        );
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

    const pausedStates = [
      'pauseddl',
      'stoppeddl',
    ];

    if (pausedStates.includes(state)) {
      console.log(
        `[Stremio] Resuming torrent ${hash} (qBittorrent ID: ${torrent.hash})`
      );

      await qbit.resumeTorrent(torrent.hash);
    }

    if (isTorrentComplete(torrent)) {
      await downloadRegistry.markCompleted(hash);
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
    // No marcamos ERROR por excepciones internas o fallos
    // transitorios de comunicación. Se conserva el último estado.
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
    console.log(
      `[Stremio] Reusing download operation: ${hash}`
    );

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
    console.error(
      '[Stremio] File access failed:',
      error.message
    );

    return res.status(404).send(
      'Local video file is unavailable'
    );
  }

  if (
    !stats.isFile() ||
    stats.size !== Number(file.size)
  ) {
    return res.status(404).send(
      'Local video file is unavailable'
    );
  }

  const fileSize = stats.size;
  const contentType = getContentType(file.name);

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');

  const range = req.headers.range;

  if (!range) {
    res.setHeader('Content-Length', fileSize);

    const readStream = fs.createReadStream(filePath);

    readStream.on('error', error => {
      console.error(
        '[Stremio] Local file read failed:',
        error.message
      );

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

    if (
      !Number.isSafeInteger(suffixLength) ||
      suffixLength <= 0
    ) {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      return res.status(416).end();
    }

    start = Math.max(fileSize - suffixLength, 0);
    end = fileSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === ''
      ? fileSize - 1
      : Number(match[2]);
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
    console.error(
      '[Stremio] Local file read failed:',
      error.message
    );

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

    console.log(
      `[Stremio] Requesting Torrentio: ${type}/${id}`
    );

    const response = await axios.get(torrentioEndpoint, {
      timeout: 30000,
    });

    const torrentioStreams = Array.isArray(response.data?.streams)
      ? response.data.streams
      : [];

    let torrents = [];
    let qbitAvailable = true;

    try {
      torrents = await qbit.getTorrents();

      if (!Array.isArray(torrents)) {
        throw new Error('Invalid torrent list response');
      }
    } catch (error) {
      qbitAvailable = false;

      console.error(
        '[Stremio] qBittorrent status query failed; preserving stored states:',
        error.message
      );
    }

    let registry = {};

    try {
      registry = await downloadRegistry.readRegistry();
    } catch (error) {
      console.error(
        '[Stremio] Registry read failed; continuing without registry updates:',
        error.message
      );
    }

    const processedStreams = await Promise.all(
      torrentioStreams.map(async stream => {
        const hash = normalizeHash(stream.infoHash);

        if (!isValidHash(hash)) {
          return decorateStream(
            stream,
            null,
            null,
            qbitAvailable
          );
        }

        const torrent = qbitAvailable
          ? qbit.findTorrentByHash(torrents, hash)
          : null;

        const entry = registry[hash] || null;

        return decorateStream(
          stream,
          torrent,
          entry,
          qbitAvailable
        );
      })
    );

    const sortedStreams = sortStreams(processedStreams);

    console.log(
      `[Stremio] Returned ${sortedStreams.length} streams for ${id}`
    );

    res.json({
      streams: sortedStreams,
    });
  } catch (error) {
    console.error(
      '[Stremio] Stream request failed:',
      error.message
    );

    res.status(502).json({
      streams: [],
      error: 'Unable to retrieve streams',
      message: error.message,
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

    try {
      await downloadRegistry.markAccess(hash);
    } catch (error) {
      console.error(
        `[Stremio] Could not update playback activity for ${hash}:`,
        error.message
      );
    }

    const torrent = await qbit.getTorrentByHash(hash);

    if (torrent) {
      if (isTorrentError(torrent)) {
        await persistStatus(
          hash,
          'error',
          `qBittorrent reported state: ${torrent.state}`
        );

        return res.status(409).send(
          'qBittorrent reported a torrent error'
        );
      }

      const torrentId = normalizeHash(torrent.hash);

      if (isTorrentComplete(torrent)) {
        const files = await qbit.getTorrentFiles(torrentId);
        const file = getStreamFile(files, stream.fileIdx);

        if (!file) {
          // No se marca ERROR por no poder interpretar la selección.
          return res.status(404).send(
            'The selected torrent file could not be identified'
          );
        }

        const filePath = getFilePath(torrent, file);

        if (await isFileAvailable(torrent, file)) {
          console.log(
            `[Stremio] Serving local file: ${file.name} (qBittorrent ID: ${torrentId})`
          );

          return serveLocalFile(
            req,
            res,
            filePath,
            file
          );
        }

        await persistStatus(
          hash,
          'error',
          'qBittorrent reports completion but the local file is unavailable'
        );

        return res.status(503).send(
          'The completed torrent file is unavailable on disk'
        );
      }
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
    // Una excepción de API o de código no cambia el estado persistido.
    console.error(
      '[Stremio] Play request failed:',
      error.message
    );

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
