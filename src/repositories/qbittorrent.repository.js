
const axios = require('axios');
const config = require('../config');

const api = axios.create({
  baseURL: `${config.qbit.url}/api/v2`,
  timeout: 30000,
  validateStatus: () => true,
});

let sessionCookie = null;
let loginPromise = null;

// --------------------------------------------------
// AUTHENTICATION
// --------------------------------------------------

async function authenticate() {
  if (!config.qbit.pass) {
    throw new Error('QBIT_ADMIN_PASS is not configured');
  }

  if (sessionCookie) return true;
  if (loginPromise) return loginPromise;

  loginPromise = (async () => {
    try {
      const params = new URLSearchParams({
        username: config.qbit.user,
        password: config.qbit.pass,
      });

      const response = await api.post(
        '/auth/login',
        params.toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: config.qbit.url,
          },
        }
      );

      if (response.status !== 200 && response.status !== 204) {
        throw new Error(
          `Authentication HTTP ${response.status}: ${String(response.data).slice(0, 300)}`
        );
      }

      if (response.status === 200 && response.data !== 'Ok.') {
        throw new Error(
          `Authentication rejected: ${JSON.stringify(response.data)}`
        );
      }

      const cookies = response.headers['set-cookie'] || [];

      const sessionHeader = cookies.find(cookie =>
        /^(SID|QBT_SID(?:_\d+)?)=/.test(cookie)
      );

      if (!sessionHeader) {
        throw new Error(
          `Login returned HTTP ${response.status}, but no recognized session cookie was received`
        );
      }

      sessionCookie = sessionHeader.split(';')[0];

      console.log(
        `[qBittorrent] Authentication successful (${sessionCookie.split('=')[0]})`
      );

      return true;
    } finally {
      loginPromise = null;
    }
  })();

  return loginPromise;
}

// --------------------------------------------------
// HTTP REQUEST
// --------------------------------------------------

async function request(method, endpoint, data = null, options = {}) {
  if (!sessionCookie) {
    await authenticate();
  }

  const requestConfig = {
    method,
    url: endpoint,
    data,
    params: options.params,
    headers: {
      Cookie: sessionCookie,
      Referer: config.qbit.url,
      ...options.headers,
    },
  };

  let response = await api.request(requestConfig);

  if (response.status === 401 || response.status === 403) {
    sessionCookie = null;

    await authenticate();

    requestConfig.headers.Cookie = sessionCookie;

    response = await api.request(requestConfig);
  }

  if (response.status >= 400) {
    throw new Error(
      `qBittorrent API error: HTTP ${response.status}: ${String(response.data).slice(0, 300)}`
    );
  }

  return response.data;
}

// --------------------------------------------------
// APPLICATION
// --------------------------------------------------

async function getApplicationInfo() {
  const version = await request('GET', '/app/version');
  return { version };
}

async function getApplicationPreferences() {
  return request('GET', '/app/preferences');
}

// --------------------------------------------------
// TORRENT IDENTIFICATION
// --------------------------------------------------

function normalizeHash(hash) {
  return typeof hash === 'string'
    ? hash.trim().toLowerCase()
    : '';
}

/**
 * Busca un torrent por cualquiera de sus identificadores:
 * - infohash_v1: identidad estable recibida de Torrentio.
 * - infohash_v2: hash v2 completo.
 * - hash: TorrentID operativo de qBittorrent.
 *
 * Importante: el hash devuelto por qBittorrent puede cambiar
 * de v1 a v2 truncado cuando se descargan los metadatos.
 */
function findTorrentByHash(torrents, hash) {
  const normalizedHash = normalizeHash(hash);

  if (!normalizedHash || !Array.isArray(torrents)) {
    return null;
  }

  return torrents.find(torrent => {
    return (
      normalizeHash(torrent.infohash_v1) === normalizedHash ||
      normalizeHash(torrent.infohash_v2) === normalizedHash ||
      normalizeHash(torrent.hash) === normalizedHash
    );
  }) || null;
}

// --------------------------------------------------
// TORRENTS
// --------------------------------------------------

async function getTorrents(filters = {}) {
  return request('GET', '/torrents/info', null, {
    params: filters,
  });
}

/**
 * No utiliza el filtro hashes de la API porque este compara
 * contra el TorrentID operativo, no necesariamente contra
 * infohash_v1.
 *
 * Si se proporciona una lista previamente obtenida, la reutiliza.
 */
async function getTorrentByHash(hash, torrents = null) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  const torrentList = torrents || await getTorrents();

  return findTorrentByHash(torrentList, hash);
}

async function getTorrentFiles(hash) {
  if (!hash) {
    throw new Error('Torrent hash is required');
  }

  return request('GET', '/torrents/files', null, {
    params: { hash },
  });
}

// --------------------------------------------------
// ADD MAGNET
// --------------------------------------------------

async function addMagnet(magnet, options = {}) {
  if (!magnet || !magnet.startsWith('magnet:?')) {
    throw new Error('A valid magnet link is required');
  }

  const params = new URLSearchParams();

  params.append('urls', magnet);

  if (options.savepath) {
    params.append('savepath', options.savepath);
  }

  if (options.category) {
    params.append('category', options.category);
  }

  if (options.tags) {
    params.append(
      'tags',
      Array.isArray(options.tags)
        ? options.tags.join(',')
        : options.tags
    );
  }

  if (options.paused !== undefined) {
    params.append('paused', String(options.paused));
  }

  if (options.skipChecking !== undefined) {
    params.append('skip_checking', String(options.skipChecking));
  }

  return request('POST', '/torrents/add', params.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });
}

// --------------------------------------------------
// TORRENT CONTROL
// --------------------------------------------------

async function pauseTorrent(hash) {
  return request('POST', '/torrents/pause', null, {
    params: { hashes: hash },
  });
}

async function resumeTorrent(hash) {
  return request('POST', '/torrents/resume', null, {
    params: { hashes: hash },
  });
}

async function setTorrentLocation(hash, location) {
  if (!location) {
    throw new Error('Torrent destination is required');
  }

  return request(
    'POST',
    '/torrents/setLocation',
    new URLSearchParams({
      hashes: hash,
      location,
    }).toString(),
    {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }
  );
}

async function deleteTorrent(hash, deleteFiles = false) {
  return request(
    'POST',
    '/torrents/delete',
    new URLSearchParams({
      hashes: hash,
      deleteFiles: String(deleteFiles),
    }).toString(),
    {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }
  );
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
  authenticate,
  request,

  getApplicationInfo,
  getApplicationPreferences,

  getTorrents,
  getTorrentByHash,
  findTorrentByHash,
  getTorrentFiles,
  addMagnet,

  pauseTorrent,
  resumeTorrent,
  setTorrentLocation,
  deleteTorrent,
};
