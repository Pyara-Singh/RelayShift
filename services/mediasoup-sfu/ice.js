const { createHmac } = require('node:crypto');

function iceServers(config, userId, now = Date.now()) {
  const servers = [{ urls: config.stunUrls }];
  if (config.turnUrls.length) {
    const username = `${Math.floor(now / 1000) + config.turnTtl}:${userId}`;
    const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
    servers.push({ urls: config.turnUrls, username, credential });
  }
  return servers;
}
module.exports = { iceServers };
