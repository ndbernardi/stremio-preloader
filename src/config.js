require('dotenv').config();

const path = require('path');

const hostIp = process.env.HOST_IP?.trim();

if (!hostIp) {
  throw new Error(
    '[Config] HOST_IP is required. Check your environment configuration.'
  );
}

const downloadDir = process.env.DOWNLOAD_DIR || '/downloads/torrents';
const dataDir = process.env.DATA_DIR || '/app/data';

module.exports = {
  port: parseInt(process.env.PORT, 10) || 7000,

  addon: {
    id: process.env.ADDON_ID || 'com.dbcraft.stremio-preloader',
    name: process.env.ADDON_NAME || 'Stremio Preloader',
  },

  hostIp,

  qbit: {
    url: (process.env.QBIT_URL || 'http://qbittorrent:7001')
      .replace(/\/$/, ''),
    user: process.env.QBIT_USER || 'admin',
    pass: process.env.QBIT_PASS || '',
  },

  torrentioUrl: (
    process.env.TORRENTIO_URL || 'https://torrentio.strem.fun'
  ).replace(/\/$/, ''),

  paths: {
    base: downloadDir,
    torrents: downloadDir,
    data: dataDir,
  },

  cache: {
    maxGb: parseFloat(process.env.CACHE_MAX_GB) || 300,
    cleanupHours: parseFloat(process.env.CLEANUP_HOURS) || 72,
  },
};
