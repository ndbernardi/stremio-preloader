
const express = require('express');
const router = express.Router();

const stremioController = require('../controllers/stremio.controller');

router.get('/manifest.json', stremioController.manifest);
router.get('/stream/:type/:id.json', stremioController.streams);
router.head('/play', stremioController.play);
router.get('/play', stremioController.play);

module.exports = router;
