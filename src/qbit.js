
const axios = require('axios');
const fs = require('fs/promises');
const config = require('./config');

// =====================================================
// qBittorrent Web API Client
// =====================================================

const api = axios.create({
  baseURL: `${config.qbit.url}/api/v2`,
  timeout: 15000,
  validateStatus: status => status >= 200 && status < 500,
});

let sessionCookie = null;
let loginPromise = null;

// =====================================================
// Authentication
// =====================================================

async function authenticate() {
  if (loginPromise) {
    return loginPromise;
  }

  loginPromise = (async () => {
    try {
      const params = new URLSearchParams({
        username: config.qbit.user,
        password: config.qbit.pass,
      });

      const response = await api.post('/auth/login', params, {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: config.qbit.url,
          Origin: config.qbit.url,
        },
      });

      if (response.status !== 200 || response.data !== 'Ok.') {
        throw new Error(
          `qBittorrent authentication failed: ${response.data}`
        );
      }

      const cookies = response.headers['set-cookie'] || [];
      const sidCookie = cookies.find(cookie =>
        cookie.startsWith('SID=')
      );

      if (!sidCookie) {
        throw new Error('qBittorrent did not return a SID cookie');
      }

      sessionCookie = sidCookie.split(';')[0];

      console.log('[qBittorrent] Authentication successful');

      return true;
    } finally {
      loginPromise = null;
    }
  })();

  return loginPromise;
}

// =====================================================
// Internal API request
// =====================================================

async function request(method, endpoint, data = null, retry = true) {
  if (!sessionCookie) {
    await authenticate();
  }

  try {
    const response = await api.request({
      method,
      url: endpoint,
      data,
      headers: {
        Cookie: sessionCookie,
        Referer: config.qbit.url,
        Origin: config.qbit.url,
        ...(data instanceof URLSearchParams
          ? { 'Content-Type': 'application/x-www-form-urlencoded' }
          : {}),
      },
    });

    if (response.status === 401 || response.status === 403) {
      if (retry) {
        sessionCookie = null;
        await authenticate();
        return request(method, endpoint, data, false);
      }

      throw new Error(
        `qBittorrent authentication rejected (${response.status})`
      );
    }

    if (response.status >= 400) {
      throw new Error(
        `qBittorrent API error ${response.status}: ${response.data}`
      );
    }

    return response.data;
  } catch (error) {
    if (error.response) {
      throw new Error(
        `qBittorrent API error: ${error.response.status}`
      );
    }

    throw error;
  }
}

// =====================================================
// Initialization
// =====================================================

async function initialize() {
  // Create directories shared with the qBittorrent container.
  await Promise.all([
    fs.mkdir(config.paths.incomplete, { recursive: true }),
    fs.mkdir(config.paths.completed, { recursive: true }),
  ]);

  await authenticate();

  // Keep incomplete downloads separate from completed files.
  const preferences = {
    temp_path_enabled: true,
    temp_path: config.paths.incomplete,
  };

  await request(
    'post',
    '/app/setPreferences',
    new URLSearchParams({
      json: JSON.stringify(preferences),
    })
  );

  console.log('[qBittorrent] Download directories configured');

  return true;
}

// =====================================================
// Torrent information
// =====================================================

async function getTorrents() {
  return request('get', '/torrents/info');
}

async function getTorrent(infoHash) {
  if (!infoHash) {
    throw new Error('Torrent infoHash is required');
  }

  const torrents = await request('get', '/torrents/info', null);

  return torrents.find(
    torrent => torrent.hash.toLowerCase() === infoHash.toLowerCase()
  ) || null;
}

async function getTorrentFiles(infoHash) {
  if (!infoHash) {
    throw new Error('Torrent infoHash is required');
  }

  return request(
    'get',
    `/torrents/files?hash=${encodeURIComponent(infoHash)}`
  );
}

// =====================================================
// Add torrent
// =====================================================

function extractInfoHash(magnet) {
  try {
    const url = new URL(magnet);
    const xt = url.searchParams.get('xt');

    const match = xt && xt.match(/^urn:btih:([a-fA-F0-9]{40})$/i);

    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

async function addTorrent(magnet) {
  if (!magnet || !magnet.startsWith('magnet:?')) {
    throw new Error('A valid magnet link is required');
  }

  const infoHash = extractInfoHash(magnet);

  // Avoid adding the same torrent twice.
  if (infoHash) {
    const existing = await getTorrent(infoHash);

    if (existing) {
      return {
        added: false,
        existing: true,
        torrent: existing,
      };
    }
  }

  const params = new URLSearchParams({
    urls: magnet,
    savepath: config.paths.completed,
    paused: 'false',
    autoTMM: 'false',
  });

  const response = await request(
    'post',
    '/torrents/add',
    params
  );

  if (response !== 'Ok.') {
    throw new Error(`Failed to add torrent: ${response}`);
  }

  console.log(
    `[qBittorrent] Torrent added: ${infoHash || 'hash pending'}`
  );

  return {
    added: true,
    existing: false,
    infoHash,
  };
}

// =====================================================
// Progress and status
// =====================================================

async function getProgress(infoHash) {
  const torrent = await getTorrent(infoHash);

  if (!torrent) {
    return null;
  }

  return {
    hash: torrent.hash,
    name: torrent.name,
    progress: torrent.progress,
    size: torrent.size,
    downloaded: torrent.downloaded,
    amountLeft: torrent.amount_left,
    downloadSpeed: torrent.dlspeed,
    uploadSpeed: torrent.upspeed,
    state: torrent.state,
    isComplete: torrent.progress >= 1 && torrent.amount_left === 0,
    savePath: torrent.save_path,
    completionOn: torrent.completion_on,
  };
}

// =====================================================
// Torrent management
// =====================================================

async function pauseTorrent(infoHash) {
  return request(
    'post',
    '/torrents/stop',
    new URLSearchParams({ hashes: infoHash })
  );
}

async function resumeTorrent(infoHash) {
  return request(
    'post',
    '/torrents/start',
    new URLSearchParams({ hashes: infoHash })
  );
}

async function deleteTorrent(infoHash, deleteFiles = true) {
  if (!infoHash) {
    throw new Error('Torrent infoHash is required');
  }

  return request(
    'post',
    '/torrents/delete',
    new URLSearchParams({
      hashes: infoHash,
      deleteFiles: String(deleteFiles),
    })
  );
}

// =====================================================
// Exports
// =====================================================

module.exports = {
  initialize,
  authenticate,
  addTorrent,
  getTorrents,
  getTorrent,
  getTorrentFiles,
  getProgress,
  pauseTorrent,
  resumeTorrent,
  deleteTorrent,
};
