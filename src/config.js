require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { discoverEnvironment } = require('./services/environment-discover.service');

function readPropertiesFile(filePath) {
  const properties = {};
  const contents = fs.readFileSync(filePath, 'utf8');

  contents.split(/\r?\n/).forEach((line, index) => {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith('#') || trimmedLine.startsWith('!')) {
      return;
    }

    const separatorIndex = trimmedLine.indexOf('=');
    if (separatorIndex < 1) {
      throw new Error(
        `[Config] Invalid property on line ${index + 1} in ${filePath}.`
      );
    }

    const key = trimmedLine.slice(0, separatorIndex).trim();
    const value = trimmedLine.slice(separatorIndex + 1).trim();
    properties[key] = value;
  });

  return properties;
}

const propertiesFilePath = path.resolve(__dirname, '../app.properties');
const appProperties = readPropertiesFile(propertiesFilePath);

const propertiesEnvironment = discoverEnvironment();

const environmentPropertiesPath = path.resolve(
  __dirname,
  `../app.${propertiesEnvironment}.properties`
);
const environmentProperties = readPropertiesFile(environmentPropertiesPath);

const addonId = environmentProperties['addon.id']?.trim();
if (!addonId) {
  throw new Error(`[Config] addon.id is required in ${environmentPropertiesPath}.`);
}

const addonName = environmentProperties['addon.name']?.trim();
if (!addonName) {
  throw new Error(`[Config] addon.name is required in ${environmentPropertiesPath}.`);
}

const hostIp = process.env.HOST_IP?.trim();

if (!hostIp) {
  throw new Error(
    '[Config] HOST_IP is required. Check your environment configuration.'
  );
}

const qbitPortValue = process.env.QBIT_PORT?.trim();
if (!qbitPortValue) {
  throw new Error('[Config] QBIT_PORT is required. Check your environment configuration.');
}

if (!/^\d+$/.test(qbitPortValue)) {
  throw new Error('[Config] QBIT_PORT must be an integer between 1 and 65535.');
}

const qbitPort = Number(qbitPortValue);
if (!Number.isInteger(qbitPort) || qbitPort < 1 || qbitPort > 65535) {
  throw new Error('[Config] QBIT_PORT must be an integer between 1 and 65535.');
}

const qbitAdminPassword = process.env.QBIT_ADMIN_PASS;
if (!qbitAdminPassword) {
  throw new Error('[Config] QBIT_ADMIN_PASS is required. Check your environment configuration.');
}

const downloadDir = appProperties['downloads.path'];
if (!downloadDir) {
  throw new Error(
    `[Config] downloads.path is required in ${propertiesFilePath}.`
  );
}
const torrentioUrl = appProperties['torrentio.url']?.trim();
if (!torrentioUrl) {
  throw new Error(
    `[Config] torrentio.url is required in ${propertiesFilePath}.`
  );
}
const dataDir = process.env.DATA_DIR || '/app/data';

module.exports = {
  port: parseInt(process.env.PORT, 10) || 7000,

  addon: {
    id: addonId,
    name: addonName,
  },

  hostIp,

  qbit: {
    url: `http://qbittorrent:${qbitPort}`,
    port: qbitPort,
    user: 'admin',
    pass: qbitAdminPassword,
  },

  torrentioUrl: torrentioUrl.replace(/\/$/, ''),

  paths: {
    base: downloadDir,
    torrents: downloadDir,
    data: dataDir,
  },

  cache: {
    cleanupHours: parseFloat(process.env.CLEANUP_HOURS) || 72,
  },
};
