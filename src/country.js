const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Reader } = require('mmdb-lib');

const db = new Reader(readFileSync(path.join(__dirname, 'data', 'dbip-country-ipv4.mmdb')));
const cache = new Map();

function country(ip) {
  if (!cache.has(ip)) {
    if (cache.size >= 50_000) cache.clear();
    cache.set(ip, db.get(ip)?.country_code || '');
  }
  return cache.get(ip);
}

module.exports = country;
