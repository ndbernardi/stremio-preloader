const config = require('./config');
const express = require('express');
const cors = require('cors');
const qbit = require('./repositories/qbittorrent.repository');
const cleanup = require('./cleanup');
const qbitConfigJob = require('../jobs/qbitconfig.job');

const torrentsRoutes = require('./routes/torrents.routes');
const stremioRoutes = require('./routes/stremio.routes');

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Torrent management API
app.use('/torrents', torrentsRoutes);

// Stremio addon API
app.use('/stremio', stremioRoutes);

// qBittorrent health check
app.get('/qbittorrent', async (req, res) => {
  try {
    const info = await qbit.getApplicationInfo();

    res.json({
      status: 'ok',
      service: 'qbittorrent',
      version: info.version,
    });
  } catch (error) {
    res.status(502).json({
      status: 'error',
      service: 'qbittorrent',
      message: error.message,
    });
  }
});

async function start() {
  // Seed qBittorrent's persisted WebUI credentials before Compose starts it.
  await qbitConfigJob.prepareQbitConfig();

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`[Stremio Preloader] Listening on port ${config.port}`);

    cleanup.start();
    qbitConfigJob.startQbitConfigJob();
  });
}

start().catch(error => {
  console.error(`[Stremio Preloader] Startup failed: ${error.message}`);
  process.exit(1);
});
