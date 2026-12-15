const test = require('node:test');
const assert = require('node:assert/strict');
const workshopInfo = require('../src/workshop-info');

const item = id => ({ result: 1, publishedfileid: id, creator: '76561197960265729',
  preview_url: 'https://images.steamusercontent.com/ugc/123/abc/', time_updated: 123 });

test('visible covers share one request with opening a card and reuse the author by Steam ID', async () => {
  const calls = [];
  const info = workshopInfo(async (url, options) => {
    calls.push(url);
    if (options.method === 'POST') {
      assert.equal(options.body.get('itemcount'), '2');
      return Response.json({ response: { publishedfiledetails: [item('2'), item('1')] } });
    }
    assert.equal(url, 'https://steamcommunity.com/miniprofile/1/json');
    return Response.json({ persona_name: 'DaOne' });
  });
  const [covers, first] = await Promise.all([info.previews(['1', '2', '1']), info.details('1')]);
  assert.equal(first.author, 'DaOne');
  assert.equal(covers[0].preview, first.preview);
  assert.match(first.preview, /imw=144/u);
  assert.equal((await info.details('2')).author, 'DaOne');
  assert.equal(calls.length, 2);
});

test('profile XML fallback preserves brackets in the author name and rejects off-site previews', async () => {
  const info = workshopInfo(async (url, options) => {
    if (options.method === 'POST') return Response.json({ response: {
      publishedfiledetails: [{ ...item('1'), preview_url: 'https://example.org/ugc/image' }],
    } });
    if (url.includes('/miniprofile/')) throw new Error('offline');
    return new Response('<steamID><![CDATA[[Team] Player]]></steamID>');
  });
  assert.deepEqual(await info.details(1), { author: '[Team] Player', updated: 123000, preview: '' });
});
