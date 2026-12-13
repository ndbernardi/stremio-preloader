

const express = require('express');
const cors = require('cors');
const config = require('./config');

const torrentsRoutes = require('./routes/torrents.routes');

const app = express();

app.use(cors());
app.use(express.json());

app.use('/torrents', torrentsRoutes);

app.get('/qbittorrent', async (req, res) => {
  try {
    const qbit = require('./qbit');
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

app.listen(config.port, '0.0.0.0', () => {
  console.log(`[Stremio Preloader] Listening on port ${config.port}`);
});
