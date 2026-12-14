// Runs in the official StreamKit setup page, using only its authorized session.
async function directory(guildId) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const valid = id => typeof id === 'string' && /^\d{17,20}$/u.test(id);
  if (!guildId && !window.rpc?.authenticated) {
    for (let i = 0; i < 40 && !window.rpc?.authenticated; i++) {
      const button = [...document.querySelectorAll('button')].find(item => /install for obs/i.test(item.textContent));
      if (button) { button.click(); break; }
      await wait(125);
    }
  }
  for (let i = 0; i < 180 && !window.rpc?.authenticated; i++) await wait(250);
  if (!window.rpc?.authenticated || (guildId && !valid(guildId))) throw new Error('StreamKit unavailable');
  const response = await Promise.race([
    guildId ? window.rpc.request('GET_CHANNELS', { guild_id: guildId }) : window.rpc.request('GET_GUILDS', {}),
    wait(12000).then(() => { throw new Error('StreamKit timeout'); }),
  ]);
  const items = (response?.data || response)?.[guildId ? 'channels' : 'guilds'];
  if (!Array.isArray(items)) throw new Error('StreamKit unavailable');
  return items.filter(row => valid(row?.id) && typeof row.name === 'string' &&
    (!guildId || [0, 5, 10, 11, 12].includes(row.type))).slice(0, 1000).map(row => ({
      id: row.id, name: row.name.slice(0, 120),
      icon: !guildId && /^(?:a_)?[0-9a-f]{32}$/u.test(row.icon) ? row.icon : '',
    }));
}
module.exports = directory;
