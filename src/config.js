
require('dotenv').config();

const path = require('path');

const hostIp = process.env.HOST_IP?.trim();

if (!hostIp) {
  throw new Error(
    '[Config] HOST_IP is required. Check your environment configuration.'
  );
}

const downloadDir = process.env.DOWNLOAD_DIR || '/downloads';
const dataDir = process.env.DATA_DIR || '/app/data';

module.exports = {
  port: parseInt(process.env.PORT, 10) || 7000,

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
    incomplete: path.join(downloadDir, 'incomplete'),
    completed: path.join(downloadDir, 'completed'),
    data: dataDir,
  },

  cache: {
    maxGb: parseFloat(process.env.CACHE_MAX_GB) || 300,
    cleanupHours: parseFloat(process.env.CLEANUP_HOURS) || 72,
  },
};
