const qbit = require('../repositories/qbittorrent.repository');
const torrentio = require('../repositories/torrentio.repository');
const config = require('../config');

function getManifest() {
  return {
    id: config.addon.id,
    version: '1.0.0',
    name: config.addon.name,
    description: 'Torrentio streams with local torrent preloading',
    resources: ['stream'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
  };
}

async function getStreams(type, id) {
  return torrentio.getStreams(type, id);
}

function normalizeHash(hash) {
  return typeof hash === 'string' ? hash.trim().toLowerCase() : '';
}

function isValidHash(hash) {
  return /^[a-f0-9]{40}$/i.test(hash);
}

async function getTorrentsForStreams(streams, registry) {
  const needsQbit = streams.some(stream => {
    const hash = normalizeHash(stream.infoHash);

    return isValidHash(hash) && registry[hash]?.status !== 'ready';
  });

  if (!needsQbit) return [];

  const torrents = await qbit.getTorrents();

  if (!Array.isArray(torrents)) {
    throw new Error('Invalid torrent list response');
  }

  return torrents;
}

function findTorrentByHash(torrents, hash) {
  return qbit.findTorrentByHash(torrents, hash);
}

async function getTorrentByHash(hash) {
  return qbit.getTorrentByHash(hash);
}

async function addMagnet(magnet) {
  return qbit.addMagnet(magnet);
}

async function resumeTorrent(hash) {
  return qbit.resumeTorrent(hash);
}

async function getTorrentFiles(hash) {
  return qbit.getTorrentFiles(hash);
}

module.exports = {
  getManifest,
  getStreams,
  getTorrentsForStreams,
  findTorrentByHash,
  getTorrentByHash,
  getTorrentFiles,
  addMagnet,
  resumeTorrent,
};
