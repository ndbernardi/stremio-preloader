
const express = require('express');
const router = express.Router();

const torrentsController = require('../controllers/torrents.controller');

router.get('/', torrentsController.list);
router.get('/:hash', torrentsController.getByHash);
router.post('/', torrentsController.add);

module.exports = router;
