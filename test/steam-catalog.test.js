const test = require('node:test');
const assert = require('node:assert/strict');
const Steam = require('../src/steam');

test('a silent Steam server list releases its request before the overall deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const request = {};
  const released = [];
  const client = {
    requestList: () => request,
    releaseList: (_matchmaking, handle) => released.push(handle),
  };
  const result = assert.rejects(
    Steam.prototype.servers.call(client, null, 120_000, () => assert.fail('No servers should have arrived')),
    /Steam не вернул доступные серверы/,
  );
  for (let elapsed = 0; elapsed < 12_000; elapsed += 100) {
    t.mock.timers.tick(100);
    await Promise.resolve();
  }
  await result;
  assert.deepEqual(released, [request]);
});
