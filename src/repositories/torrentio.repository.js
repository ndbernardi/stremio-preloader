const axios = require('axios');
const config = require('../config');

async function getStreams(type, id) {
  const endpoint =
    `${config.torrentioUrl}/stream/${type}/${encodeURIComponent(id)}.json`;

  const response = await axios.get(endpoint, {
    timeout: 30000,
  });

  return Array.isArray(response.data?.streams)
    ? response.data.streams
    : [];
}

module.exports = {
  getStreams,
};
