'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const cron = require('node-cron');

const DEFAULT_CONFIG_FILE = '/config/qBittorrent/qBittorrent.conf';
const DEFAULT_RETRY_INTERVAL_MS = 2000;
const DEFAULT_RETRY_TIMEOUT_MS = 60000;
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_SALT_BYTES = 16;
const PBKDF2_KEY_BYTES = 64;
const QBIT_CONFIG_CRON = '0 0 * * 0';
const QBIT_CONFIG_TIMEZONE = 'America/Argentina/Buenos_Aires';

let activeJobPromise = null;

function readRequiredEnvironment() {
  const qbitUrl = process.env.QBIT_URL?.trim();
  if (!qbitUrl) {
    throw new Error('QBIT_URL is required to configure qBittorrent.');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(qbitUrl);
  } catch {
    throw new Error('QBIT_URL must be a valid HTTP or HTTPS URL.');
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('QBIT_URL must use HTTP or HTTPS.');
  }

  // Load existing project configuration only after checking QBIT_URL so this
  // job never silently uses config.js's fallback URL.
  const config = require('../src/config');
  const username = config.qbit.user?.trim();
  const password = config.qbit.pass;
  const downloadPath = config.paths.torrents?.trim();

  if (!username) {
    throw new Error('QBIT_USER is required to configure qBittorrent.');
  }

  if (!password) {
    throw new Error('QBIT_PASS is required to configure qBittorrent.');
  }

  if (!downloadPath) {
    throw new Error('DOWNLOAD_DIR is required to configure qBittorrent.');
  }

  return { username, password, downloadPath };
}

function getQbitRepository() {
  return require('../src/repositories/qbittorrent.repository');
}

function makePasswordHash(password) {
  const salt = crypto.randomBytes(PBKDF2_SALT_BYTES);
  const hash = crypto.pbkdf2Sync(
    password,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEY_BYTES,
    'sha512'
  );

  return `@ByteArray(${salt.toString('base64')}:${hash.toString('base64')})`;
}

function escapeIniValue(value) {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, ' ');
}

function updateIniSection(contents, sectionName, values) {
  const lines = contents.split(/\r?\n/);
  const sectionHeader = `[${sectionName}]`;
  let sectionStart = lines.findIndex(line => line.trim() === sectionHeader);

  if (sectionStart === -1) {
    if (lines.length && lines[lines.length - 1] !== '') {
      lines.push('');
    }
    lines.push(sectionHeader);
    sectionStart = lines.length - 1;
  }

  let sectionEnd = lines.findIndex(
    (line, index) => index > sectionStart && /^\s*\[[^\]]+\]\s*$/.test(line)
  );
  if (sectionEnd === -1) sectionEnd = lines.length;

  for (const [key, value] of Object.entries(values)) {
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const keyPattern = new RegExp(`^\\s*${escapedKey}\\s*=`);
    const existingIndex = lines.findIndex(
      (line, index) => index > sectionStart && index < sectionEnd && keyPattern.test(line)
    );
    const setting = `${key}=${value}`;

    if (existingIndex !== -1) {
      lines[existingIndex] = setting;
      continue;
    }

    lines.splice(sectionEnd, 0, setting);
    sectionEnd += 1;
  }

  return lines.join('\n');
}

async function writeAtomically(filePath, contents) {
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;

  try {
    await fs.writeFile(temporaryPath, contents, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

/** Write credentials before Compose starts the qBittorrent service. */
async function prepareQbitConfig() {
  const { username, password } = readRequiredEnvironment();
  const configFile = path.resolve(
    process.env.QBIT_CONFIG_FILE || DEFAULT_CONFIG_FILE
  );

  await fs.mkdir(path.dirname(configFile), { recursive: true });

  let contents;
  try {
    contents = await fs.readFile(configFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    contents = '';
  }

  const passwordHash = makePasswordHash(password);
  contents = updateIniSection(contents, 'WebUI', {
    Username: escapeIniValue(username),
    Password_PBKDF2: `"${passwordHash}"`,
  });

  await writeAtomically(configFile, `${contents.replace(/\n+$/, '')}\n`);
  console.log('[qBittorrent config job] Prepared initial WebUI credentials.');
  return { skipped: false };
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function isAuthenticationFailure(error) {
  return /Authentication HTTP (401|403)|Authentication rejected/i.test(error.message);
}

async function applyQbitPreferences() {
  const settings = readRequiredEnvironment();
  const qbittorrent = getQbitRepository();
  const retryIntervalMs = Math.max(
    250,
    Number(process.env.QBIT_JOB_RETRY_INTERVAL_MS) || DEFAULT_RETRY_INTERVAL_MS
  );
  const retryTimeoutMs = Math.max(
    retryIntervalMs,
    Number(process.env.QBIT_JOB_RETRY_TIMEOUT_MS) || DEFAULT_RETRY_TIMEOUT_MS
  );
  const deadline = Date.now() + retryTimeoutMs;
  let lastError;
  let applicationInfo;

  do {
    try {
      applicationInfo = await qbittorrent.getApplicationInfo();
      break;
    } catch (error) {
      if (isAuthenticationFailure(error)) {
        throw new Error(
          'qBittorrent is reachable but rejected QBIT_USER/QBIT_PASS. ' +
          'Prepare qBittorrent.conf before starting its container.'
        );
      }

      lastError = error;
      if (Date.now() >= deadline) break;
      await delay(retryIntervalMs);
    }
  } while (Date.now() < deadline);

  if (!applicationInfo) {
    throw new Error(
      `Could not connect to qBittorrent after ${retryTimeoutMs} ms. ` +
      `Last error: ${lastError?.message || 'unknown error'}`
    );
  }

  const currentPreferences = await qbittorrent.getApplicationPreferences();
  const preferencesMatch =
    currentPreferences.web_ui_username === settings.username &&
    currentPreferences.save_path === settings.downloadPath;

  if (preferencesMatch) {
    console.log('[qBittorrent config job] Connection and settings are already correct; skipping.');
    return { skipped: true, version: applicationInfo.version };
  }

  const preferences = {
    web_ui_username: settings.username,
    web_ui_password: settings.password,
    save_path: settings.downloadPath,
  };
  const form = new URLSearchParams({ json: JSON.stringify(preferences) });

  await qbittorrent.request(
    'POST',
    '/app/setPreferences',
    form.toString(),
    {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }
  );

  const updatedPreferences = await qbittorrent.getApplicationPreferences();
  if (
    updatedPreferences.web_ui_username !== settings.username ||
    updatedPreferences.save_path !== settings.downloadPath
  ) {
    throw new Error('qBittorrent preferences do not match the environment configuration.');
  }

  // The password is write-only in app/preferences. A fresh authenticated API
  // request also exercises the repository's session renewal after password set.
  await qbittorrent.getApplicationInfo();

  console.log('[qBittorrent config job] Applied and verified preferences through the repository.');
  return { skipped: false, version: applicationInfo.version };
}

async function runQbitConfigJob() {
  if (activeJobPromise) return activeJobPromise;

  activeJobPromise = runQbitConfigJobOnce().finally(() => {
    activeJobPromise = null;
  });

  return activeJobPromise;
}

async function runQbitConfigJobOnce() {
  try {
    return await applyQbitPreferences();
  } catch (error) {
    console.error(`[qBittorrent config job] ${error.message}`);
    throw error;
  }
}

function startQbitConfigJob() {
  const task = cron.schedule(
    QBIT_CONFIG_CRON,
    () => {
      runQbitConfigJob().catch(() => {});
    },
    { timezone: QBIT_CONFIG_TIMEZONE }
  );

  runQbitConfigJob().catch(() => {});
  console.log('[qBittorrent config job] Scheduled to run weekly and at API startup.');

  return task;
}

async function main() {
  const mode = process.argv[2] || 'apply';

  if (mode === 'prepare') {
    await prepareQbitConfig();
    return;
  }

  if (mode === 'apply') {
    await applyQbitPreferences();
    return;
  }

  throw new Error(`Unknown qBittorrent config job mode: ${mode}`);
}

if (require.main === module) {
  main().catch(error => {
    console.error(`[qBittorrent config job] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  prepareQbitConfig,
  applyQbitPreferences,
  runQbitConfigJob,
  startQbitConfigJob,
};
