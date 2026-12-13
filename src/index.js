
const express = require('express');
const cors = require('cors');
const config = require('./config');

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'stremio-preloader',
  });
});

app.listen(config.port, '0.0.0.0', () => {
  console.log(`[Stremio Preloader] Listening on port ${config.port}`);
});
