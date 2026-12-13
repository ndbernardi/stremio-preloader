const axios = require('axios');
const config = require('./config');

const api = axios.create({
  baseURL: `${config.qbit.url}/api/v2`,
  timeout: 15000,
});

let sessionCookie = null;
let loginPromise = null;

async function authenticate() {
  if (!config.qbit.pass) {
    throw new Error('QBIT_PASS is not configured');
  }

  if (sessionCookie) return true;
  if (loginPromise) return loginPromise;

  loginPromise = (async () => {
    try {
      const params = new URLSearchParams({
        username: config.qbit.user,
        password: config.qbit.pass,
      });

      const response = await api.post('/auth/login', params, {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: config.qbit.url,
        },
      });

      if (response.status !== 200 || response.data !== 'Ok.') {
        throw new Error('qBittorrent authentication failed');
      }

      const cookies = response.headers['set-cookie'] || [];
      const sidCookie = cookies.find(cookie => cookie.startsWith('SID='));

      if (!sidCookie) {
        throw new Error('qBittorrent did not return a SID cookie');
      }

      sessionCookie = sidCookie.split(';')[0];

      console.log('[qBittorrent] Authentication successful');

      return true;
    } finally {
      loginPromise = null;
    }
  })();

  return loginPromise;
}

async function request(method, endpoint, data = null) {
  if (!sessionCookie) {
    await authenticate();
  }

  const response = await api.request({
    method,
    url: endpoint,
    data,
    headers: {
      Cookie: sessionCookie,
      Referer: config.qbit.url,
    },
    validateStatus: () => true,
  });

  if (response.status === 401 || response.status === 403) {
    sessionCookie = null;
    throw new Error('qBittorrent session expired or rejected');
  }

  if (response.status >= 400) {
    throw new Error(`qBittorrent API error: ${response.status}`);
  }

  return response.data;
}

module.exports = {
  authenticate,
  request,
};
