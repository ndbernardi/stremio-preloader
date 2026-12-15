const torrentsService = require('../services/torrents.service');

async function list(req, res) {
  try {
    const torrents = await torrentsService.list();

    res.json({
      status: 'ok',
      count: torrents.length,
      torrents,
    });
  } catch (error) {
    console.error('[Torrents] List failed:', error.message);

    res.status(502).json({
      status: 'error',
      message: error.message,
    });
  }
}

async function getByHash(req, res) {
  try {
    const torrent = await torrentsService.getByHash(req.params.hash);

    if (!torrent) {
      return res.status(404).json({
        status: 'not_found',
        hash: req.params.hash,
      });
    }

    res.json({
      status: 'ok',
      torrent,
    });
  } catch (error) {
    console.error('[Torrents] Lookup failed:', error.message);

    res.status(502).json({
      status: 'error',
      message: error.message,
    });
  }
}

async function add(req, res) {
  try {
    const result = await torrentsService.add(req.body?.magnet);

    if (result.status === 'added') {
      console.log(`[Torrents] Magnet accepted: ${result.hash}`);
    }

    const { statusCode, ...body } = result;

    if (statusCode) {
      return res.status(statusCode).json(body);
    }

    res.json(body);
  } catch (error) {
    console.error('[Torrents] Add failed:', error.message);

    res.status(502).json({
      status: 'error',
      message: error.message,
    });
  }
}

module.exports = {
  list,
  getByHash,
  add,
};
