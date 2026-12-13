
require('dotenv').config();

const path = require('path');

const downloadDir = process.env.DOWNLOAD_DIR || '/downloads';

module.exports = {
  port: parseInt(process.env.PORT, 10) || 7000,

  hostIp: process.env.HOST_IP || '127.0.0.1',

  qbit: {
    url: (process.env.QBIT_URL || 'http://qbittorrent:7001')
      .replace(/\/$/, ''),
    user: process.env.QBIT_USER || 'admin',
    pass: process.env.QBIT_PASS || '',
  },

  torrentioUrl: (process.env.TORRENTIO_URL || 'https://strem.fun')
    .replace(/\/$/, ''),

  paths: {
    base: downloadDir,
    incomplete: path.join(downloadDir, 'incomplete'),
    completed: path.join(downloadDir, 'completed'),
  },

  cache: {
    maxGb: parseFloat(process.env.CACHE_MAX_GB) || 300,
    cleanupHours: parseFloat(process.env.CLEANUP_HOURS) || 72,
  },
};
