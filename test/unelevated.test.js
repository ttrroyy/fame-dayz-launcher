const { test } = require('node:test');
const assert = require('node:assert/strict');
const { windowsArgument } = require('../src/admin');
const { environmentBlock } = require('../src/unelevated');

test('environment block is sorted, null-separated and double-null terminated', () => {
  assert.equal(environmentBlock({ b: '2', SteamAppId: '221100', A: 'я', gone: undefined }).toString('utf16le'),
    'A=я\0b=2\0SteamAppId=221100\0\0');
});

test('command line arguments keep spaces, quotes and trailing backslashes', () => {
  assert.equal(windowsArgument('-mod=C:\\My mods\\'), '"-mod=C:\\My mods\\\\"');
  assert.equal(windowsArgument('a"b'), '"a\\"b"');
});
