const test = require('node:test');
const assert = require('node:assert/strict');
const { createProfile, smoothSupported } = require('../src/nvidia-profile');

function driver(gpu = 'NVIDIA GeForce RTX 5060 Ti') {
  const values = { latency: 1, queue: 1, ultra: 0, smooth: 0 };
  const inherited = new Set(Object.keys(values));
  const history = [];
  const profile = createProfile(callback => {
    const staged = {};
    return callback({
      gpu, driver: 62114, present: true,
      read(key) {
        if (key in staged) return { value: staged[key], local: true };
        return key in values ? { value: values[key], local: !inherited.has(key) } : null;
      },
      stage(key, value) { staged[key] = value; },
      commit() {
        history.push(staged);
        Object.assign(values, staged);
        for (const key of Object.keys(staged)) inherited.delete(key);
      },
    });
  });
  return { profile, history, values, inherited };
}

test('driver or DayZ profile unavailable disables both NVIDIA selectors', () => {
  const profile = createProfile(() => { throw new Error('not available'); });
  assert.equal(profile.read().available, false);
  assert.equal(profile.read().smoothAvailable, false);
  assert.throws(() => profile.apply({ latency: 2, smooth: true }), /nvidiaFailed/);
  profile.restore({ latency: 2, smooth: true });
});

test('unsupported GPU, missing driver component or disabled DX11 blocks Smooth Motion', () => {
  const { profile, history } = driver('NVIDIA GeForce RTX 3080');
  assert.equal(profile.read().available, true);
  assert.equal(profile.read().smoothAvailable, false);
  assert.throws(() => profile.apply({ latency: 2, smooth: true }), /nvidiaFailed/);
  assert.equal(history.length, 0);
  assert.equal(smoothSupported('GeForce RTX 4070 Ti', 58107, true, 7), false);
  assert.equal(smoothSupported('GeForce RTX 4070 Ti', 58108, true, 7), true);
  assert.equal(smoothSupported('GeForce RTX 5080', 62114, false, 7), false);
  assert.equal(smoothSupported('GeForce RTX 5080', 62114, true, 5), false);
});

test('all three modes update the UI state, scheduling and queue of the game profile', () => {
  const { profile, values } = driver();
  for (const latency of [0, 1, 2]) {
    profile.apply({ latency, smooth: false });
    assert.deepEqual(values, { latency, queue: Number(latency > 0), ultra: Number(latency === 2), smooth: 0 });
  }
  profile.apply({ latency: 0, smooth: true });
  assert.deepEqual(values, { latency: 2, queue: 1, ultra: 1, smooth: 1 });
});

test('restore only missing overrides after a driver reset and retain manual changes', () => {
  const { profile, history, values, inherited } = driver();
  const choice = { latency: 2, smooth: true };
  profile.restore(undefined);
  assert.equal(history.length, 0);
  profile.apply(choice);
  profile.restore(choice);
  assert.equal(history.length, 1);
  values.smooth = 0;
  profile.restore(choice);
  assert.equal(values.smooth, 0);
  for (const key of Object.keys(values)) inherited.add(key);
  values.latency = 0;
  profile.restore(choice);
  assert.equal(values.smooth, 1);
  assert.equal(values.latency, 2);
  assert.equal(history.length, 2);
});

test('a failed readback prevents a successful save notification', () => {
  const state = driver();
  const profile = createProfile(cb => cb({ driver: 62114, gpu: 'GeForce RTX 5080', present: true,
    read: key => ({ value: state.values[key] ?? 0, local: false }),
    stage() {}, commit() { throw new Error('should not commit'); } }));
  assert.throws(() => profile.apply({ latency: 2, smooth: false }), /nvidiaFailed/);
});
