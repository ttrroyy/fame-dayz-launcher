const metadataUrl = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/';

function workshopInfo(request = fetch) {
  const items = new Map();
  const authors = new Map();

  async function load(ids) {
    const body = new URLSearchParams({ itemcount: String(ids.length) });
    ids.forEach((id, i) => body.set('publishedfileids[' + i + ']', id));
    const response = await request(metadataUrl, { method: 'POST', body, signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new Error('Workshop unavailable');
    const result = new Map();
    for (const item of (await response.json()).response.publishedfiledetails) {
      if (item.result !== 1) continue;
      const updated = Number.isSafeInteger(item.time_updated) ? item.time_updated * 1000 : 0;
      let preview = '';
      if (/^https:\/\/(?:images\.steamusercontent\.com|steamuserimages-a\.akamaihd\.net)\/ugc\//u.test(item.preview_url)) {
        const image = new URL(item.preview_url);
        image.searchParams.set('imw', '144');
        image.searchParams.set('imh', '144');
        preview = image.href;
      }
      result.set(String(item.publishedfileid), { updated, preview, creator: String(item.creator) });
    }
    return result;
  }

  // A click during a batch reuses the same in-flight lookup.
  function metadata(ids) {
    const missing = ids.filter(id => !(items.get(id)?.expires > Date.now()));
    if (missing.length) {
      const batch = load(missing).catch(() => new Map());
      for (const id of missing) {
        const entry = { expires: Date.now() + 300000 };
        entry.value = batch.then(results => {
          if (!results.has(id)) entry.expires = Date.now() + 15000;
          return results.get(id);
        });
        items.set(id, entry);
      }
    }
    return Promise.all(ids.map(id => items.get(id).value));
  }

  async function lookup(creator) {
    const account = BigInt(creator) - 76561197960265728n;
    try {
      const response = await request('https://steamcommunity.com/miniprofile/' + account + '/json',
        { signal: AbortSignal.timeout(3500) });
      const name = response.ok && (await response.json()).persona_name;
      if (typeof name === 'string' && name.trim()) return name.trim().slice(0, 80);
    } catch { /* Try the independent profile endpoint below. */ }
    const response = await request('https://steamcommunity.com/profiles/' + creator + '/?xml=1',
      { signal: AbortSignal.timeout(4500) });
    if (!response.ok) return '';
    const match = (await response.text()).match(/<steamID>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+))\s*<\/steamID>/u);
    return (match?.[1] || match?.[2] || '').trim().slice(0, 80);
  }

  function author(creator) {
    if (!/^\d{17}$/u.test(creator)) return '';
    const cached = authors.get(creator);
    if (cached?.expires > Date.now()) return cached.value;
    const entry = { expires: Date.now() + 900000 };
    entry.value = lookup(creator).catch(() => '').then(name => {
      if (!name) entry.expires = Date.now() + 15000;
      return name;
    });
    authors.set(creator, entry);
    return entry.value;
  }

  return {
    async previews(ids) {
      if (!Array.isArray(ids) || ids.length > 50) return [];
      const keys = [...new Set(ids.map(String).filter(id => /^\d{1,20}$/u.test(id)))];
      return (await metadata(keys)).map((item, i) => ({ id: keys[i], preview: item?.preview || '' }));
    },
    async details(id) {
      const key = String(id);
      if (!/^\d{1,20}$/u.test(key)) throw new Error('Недопустимый мод.');
      const [item] = await metadata([key]);
      if (!item) return { author: '', updated: 0, preview: '' };
      const { creator, preview, updated } = item;
      return { author: await author(creator), preview, updated };
    },
  };
}

module.exports = workshopInfo;
