const assert = require('node:assert/strict');
const test = require('node:test');
const { bounds, previewDisplay, defaults, normalize, widgetUrl, sourceUrl, channelLink, shortcut, dragChanges, overlayChanges,
  alignLatestMessages } = require('../src/killfeed-layout');
const showKillfeedEmbeds = require('../src/killfeed-embeds');

test('the killfeed keeps the same layout through edits and mode changes', () => {
  const display = { x: -1920, y: 0, width: 1920, height: 1080 };
  const layout = normalize({ width: 37, height: 31, opacity: 48, textScale: 140 });
  const gamebar = normalize({ mode: 'gamebar' }, layout);
  assert.equal(gamebar.mode, 'gamebar');
  assert.deepEqual(bounds(normalize({ mode: 'window' }, gamebar), display), bounds(layout, display));
  assert.equal(normalize({ opacity: 25 }, gamebar).mode, 'gamebar');
  assert.deepEqual(normalize({ mode: 'window' }, gamebar), layout);
  // Removed 'dll' mode falls back to the window overlay.
  assert.equal(normalize({ mode: 'dll' }, layout).mode, 'window');
});

test('overlay drag, resize and appearance edits use the same normalized settings as the editor', () => {
  const layout = normalize({ x: 65, y: 30, width: 30, height: 24 });
  const display = { width: 1920, height: 1080 };
  const resized = normalize({ ...dragChanges('se', 500 * 100 / 1920, 10, layout),
    ...overlayChanges({ opacity: 40, textScale: 155 }, layout, display) }, layout);
  assert.deepEqual(resized, { ...layout, width: 35, height: 34, opacity: 40, textScale: 155 });
  const moved = normalize(overlayChanges({ move: { x: -192, y: 54 } }, resized, display), resized);
  assert.deepEqual(moved, { ...resized, x: 55, y: 35 });
  assert.deepEqual(overlayChanges({ opacity: '90', url: 'https://example.com' }, moved, display), {});
  assert.deepEqual(dragChanges('nw', 200, 200, layout), { x: 80, y: 44, width: 15, height: 10 });
  assert.deepEqual(dragChanges('w', -10, 4, layout), { x: 55, y: 30, width: 40, height: 24 });
  assert.deepEqual(dragChanges('n', 8, -200, layout), { x: 65, y: 0, width: 30, height: 54 });
});

test('only official StreamKit chat URLs can configure the overlay', () => {
  const url = 'https://streamkit.discord.com/overlay/chat/100000000000000000/100000000000000001';
  assert.equal(widgetUrl(url + '/?bg_opacity=1#test'), url);
  assert.equal(widgetUrl(url.replace('chat', 'voice')), '');
  assert.equal(widgetUrl(url.replace('discord.com', 'discord.com.example.org')), '');
  assert.equal(widgetUrl(url.replace('https://', 'https://user@')), '');
  assert.equal(widgetUrl(url.replace('https:', 'http:')), '');
});

test('the widget preserves plain killfeed wording and renders each embed with its own color and time', () => {
  const list = { addEventListener() {} };
  const chat = {
    messageContainer: list,
    state: { messages: [] },
    renderMessage: message => message.content && { props: { children: [
      { props: { children: 'original time' } },
      { props: { children: message.author.username } },
      { props: { className: 'message', children: message.content_parsed } },
    ] } },
    contentParser: value => value,
    forceUpdate() { this.updated = true; },
  };
  list.__reactFiber$fixture = { return: { stateNode: chat } };
  const defaultView = {};
  showKillfeedEmbeds({ querySelector: () => list, defaultView }, { gun: '🔫', rocket: '🚀' },
    { '🌍': null, '🚀': 'rocket', '🇺🇦': 'flag', '👩‍💻': 'coder', '👍🏽': 'thumb', '❤': 'heart', '🔫': 'data:image/svg+xml;base64,dGVzdA==' },
    'ru', alignLatestMessages);
  assert.equal(chat.updated, true);

  const timestamp = new Date();
  timestamp.setHours(13, 39, 0, 0);
  const author = { username: 'Integration', bot: true };
  const entry = { id: '1', content: '', author, timestamp: timestamp.toISOString(), embeds: [{
    type: 'rich',
    title: '**Chernarus PLUS**',
    description: 'Player A kill player Player B',
    color: 0xe05320,
    fields: [{ name: ':gun: __Weapon:__', value: 'M4-A1' }, { name: 'Distance:', value: '13 m' }],
    footer: { text: 'Midnight.Log' },
    timestamp: timestamp.toISOString(),
  }, { description: 'Second embed' }] };
  const [, time, name, plainBody, first, second] = chat.renderMessage(entry).props.children;
  const text = items => items.map(item =>
    item.type === 'emoji' ? item.alt : Array.isArray(item.content) ? text(item.content) : item.content).join('');
  const rows = first.props.children.slice(0, -1);
  const footer = first.props.children.at(-1);
  assert.ok(rows.every(row => row.props.className === 'fdzl-card-line'));
  assert.deepEqual(rows.map(row => text(row.props.children)),
    ['Chernarus PLUS', 'Player A kill player Player B', '🔫 Weapon:', 'M4-A1', 'Distance:', '13 m']);
  assert.equal(text(footer.props.children), 'Midnight.Log • Сегодня, в 13:39');
  assert.equal(first.props.style['--fdzl-card-accent'], '#e05320');
  assert.equal(text(second.props.children[0].props.children), 'Second embed');
  assert.equal(time.props.children, '13:39');
  assert.equal(name.props.children[0].props.children, 'Integration');
  assert.deepEqual(name.props.children[1].props, { className: 'fdzl-killfeed-bot', children: 'БОТ' });
  assert.equal(plainBody, null);
  assert.equal(rows[2].props.children[0].content.find(item => item.type === 'emoji')?.src, 'data:image/svg+xml;base64,dGVzdA==');
  assert.equal(entry.content, '');
  const lines = [{ type: 'text', content: 'Scout убил Nomad (KA-M, 7m)\nENVY убил Ranger (AK-12, 15.28m)' }];
  const plain = { id: '2', author, content: lines[0].content, content_parsed: lines };
  assert.equal(chat.renderMessage(plain).props.children[3].props.children, lines);
  const heading = '⚔ Chernarus PLUS | 3pp №3 ⚔';
  const event = '👤 **piskipopki** kill player 💀 **IlyaAkbar**';
  for (const embed of [
    { fields: [{ name: heading, value: event + '\n🔫 Weapon: BC-89\n📏 Distance: 14 m' }] },
    { description: heading + ' ' + event + '\r\n🔫 Weapon: BC-89\r\n📏 Distance: 14 m' },
    { title: heading, description: event + '\n🔫 Weapon: BC-89\n📏 Distance: 14 m' },
  ]) {
    const card = chat.renderMessage({ ...entry, embeds: [embed] }).props.children[4];
    assert.deepEqual(card.props.children.slice(0, -1).map(row => text(row.props.children).replaceAll('\ufe0e', '')),
      [heading, '👤 piskipopki kill player 💀 IlyaAkbar', '🔫 Weapon: BC-89', '📏 Distance: 14 m']);
  }
  const longName = 'Survivor'.repeat(12);
  const alternate = { title: 'Livonia', description: 'First\n\nSecond', fields: [
    { name: 'Event', value: longName + '\nNext player' }, { name: 'Range', value: '87 m' },
  ] };
  const alternateCard = chat.renderMessage({ ...entry, embeds: [alternate] }).props.children[4];
  assert.deepEqual(alternateCard.props.children.slice(0, -1).map(row => text(row.props.children)),
    ['Livonia', 'First', '', 'Second', 'Event', longName, 'Next player', 'Range', '87 m']);
  const delayed = { ...entry, embeds: [{ description: '🌍\n**Survivor**' }] };
  const display = () => chat.renderMessage(delayed).props.children[4].props.children;
  assert.equal(text(display()[0].props.children), '🌍');
  assert.equal(text(display()[1].props.children), 'Survivor');
  assert.deepEqual(defaultView.fdzlIcons.needed(), ['🌍']);
  defaultView.fdzlIcons.applyBatch([['🌍', 'earth']]);
  assert.equal(display()[0].props.children[0].src, 'earth');
  assert.deepEqual(defaultView.fdzlIcons.needed(), []);
  const rich = { ...entry, embeds: [{ title: '⚔ Test ⚔', description: '**👩‍💻👍🏽🇺🇦❤️:rocket:** <a:wave:123456789012345678>' }] };
  const emojiRows = chat.renderMessage(rich).props.children[4].props.children;
  assert.equal(text(emojiRows[0].props.children), '⚔\ufe0e Test ⚔\ufe0e');
  const emojiLine = emojiRows[1].props.children;
  assert.deepEqual(emojiLine[0].content.map(item => item.src), ['coder', 'thumb', 'flag', 'heart', 'rocket']);
  assert.match(emojiLine.at(-1).src, /123456789012345678\.webp\?size=32&animated=true$/u);
  const inline = [{ type: 'strong', content: [{ type: 'text', content: '👩‍💻:rocket:' }] }];
  const formatted = chat.renderMessage({ ...plain, content_parsed: inline }).props.children[3];
  assert.deepEqual(formatted.props.children[0].content.map(item => item.src), ['coder', 'rocket']);
  assert.equal(inline[0].content[0].content, '👩‍💻:rocket:');
  const reply = chat.renderMessage({ ...plain, referenced_message: { content: 'Original', author } });
  assert.equal(text(reply.props.children.at(-2).props.children), 'Integration  Original');
  const parent = chat.renderMessage({ ...entry, thread: { message_count: 2, name: 'Discussion' } });
  assert.match(parent.props.children.at(-1).props.children[0].props.children, /2 сообщения/u);
  const hidden = chat.renderMessage({ ...plain, referenced_message: { content: 'Private', blocked: true } });
  assert.equal(hidden.props.children.at(-2), null);
  assert.equal(chat.renderMessage({ ...entry, blocked: true }), '');
});

test('Discord channel and message links resolve to the channel widget', () => {
  const channel = 'https://discord.com/channels/100000000000000000/100000000000000001';
  const widget = 'https://streamkit.discord.com/overlay/chat/100000000000000000/100000000000000001';
  assert.equal(sourceUrl(channel), widget);
  assert.equal(sourceUrl(channel + '/100000000000000002?jump=true'), widget);
  assert.equal(sourceUrl(channel.replace('discord.com', 'discordapp.com')), widget);
  assert.equal(sourceUrl(widget), widget);
  assert.equal(channelLink(normalize({ url: channel }).url), channel);
  assert.equal(sourceUrl(channel.replace('discord.com', 'discord.com.example.org')), '');
  assert.equal(sourceUrl(channel.replace('100000000000000000', '@me')), '');
});

test('geometry stays on the game monitor and zero background opacity is preserved', () => {
  const layout = normalize({ x: 87, y: 80, width: 40, height: 34, opacity: 0 });
  assert.deepEqual(layout, { ...defaults, x: 60, y: 66, width: 40, height: 34, opacity: 0 });
  assert.deepEqual(bounds(layout, { x: -1919, y: -16, width: 1919, height: 1081 }),
    { x: -768, y: 697, width: 768, height: 368 });
  assert.equal(normalize({ enabled: true }, layout).opacity, 0);
});

test('killfeed accepts standalone keys and combinations', () => {
  assert.equal(shortcut('F8'), 'F8');
  assert.equal(shortcut('Home'), 'Home');
  assert.equal(shortcut('Escape'), '');
  assert.equal(shortcut('Shift+Ctrl+F8'), 'Ctrl+Shift+F8');
  assert.equal(shortcut('Ctrl+Alt+9'), 'Ctrl+Alt+9');
  for (const key of ['A', '1', 'Tab', 'num0', 'CapsLock', 'Ctrl+;', 'Shift+numadd', 'Space', 'Backspace']) {
    assert.equal(shortcut(key), key);
  }
  assert.equal(shortcut('Ctrl+Ctrl+F8'), '');
  assert.equal(shortcut('Ctrl+A+B'), '');
});

test('killfeed restores a valid text scale and retains the channel when disconnected', () => {
  const url = 'https://streamkit.discord.com/overlay/chat/100000000000000000/100000000000000001';
  const connected = normalize({ url, enabled: true, textScale: 140 });
  const disconnected = normalize({ streamkitDisconnected: true }, connected);
  assert.deepEqual(disconnected, { ...connected, streamkitDisconnected: true });
  assert.equal(normalize({ textScale: 900 }, disconnected).textScale, 180);
  assert.equal(normalize({ textScale: 20 }, disconnected).textScale, 100);
  assert.equal(normalize({ enabled: true }).textScale, 120);
});

test('scrolling up retains the visible entry through new messages and leaving reading mode', () => {
  let reading = true;
  let onScroll;
  const first = { offsetTop: 140, offsetHeight: 50, dataset: { fdzlMessage: 'first' } };
  const list = { children: [first], clientHeight: 150, scrollHeight: 420, scrollTop: 145,
    addEventListener(_type, callback) { onScroll = callback; } };
  const chat = { messageContainer: list, state: { messages: [] }, renderMessage() {}, forceUpdate() {} };
  list.__reactFiber$fixture = { return: { stateNode: chat } };
  showKillfeedEmbeds({ querySelector: () => list, documentElement: { classList: { contains: () => reading } } },
    {}, {}, 'ru', target => target.scrollTop = target.scrollHeight);
  onScroll();
  reading = false;
  const snapshot = chat.getSnapshotBeforeUpdate();
  first.offsetTop -= 60;
  list.scrollHeight += 90;
  chat.componentDidUpdate(null, null, snapshot);
  assert.equal(list.scrollTop, 85);
  reading = true;
  list.scrollTop = list.scrollHeight - list.clientHeight;
  onScroll();
  chat.componentDidUpdate(null, null, chat.getSnapshotBeforeUpdate());
  assert.equal(list.scrollTop, list.scrollHeight);
});

test('following the latest messages keeps the first visible author attached to its card', () => {
  let padding = 0;
  const list = {
    children: [{ offsetTop: 0, offsetHeight: 120 }, { offsetTop: 128, offsetHeight: 140 }],
    clientHeight: 155,
    get scrollHeight() { return 276 + padding; },
    style: {
      removeProperty() { padding = 0; },
      setProperty(_, value) { padding = parseFloat(value); },
    },
  };
  assert.equal(alignLatestMessages(list), 128);
  assert.equal(padding, 7);
  list.clientHeight = 109;
  assert.equal(alignLatestMessages(list), 128);
  assert.equal(padding, 0);
  list.clientHeight = 290;
  assert.equal(alignLatestMessages(list), 0);
});

test('editor and overlay use the same frame at different resolutions, offsets and Windows scales', () => {
  const layout = normalize({ x: 85, y: 66, width: 15, height: 34 });
  for (const [width, height] of [[1280, 960], [1920, 1080], [1920, 1440], [3440, 1440], [3840, 2160]]) {
    for (const scaleFactor of [1, 1.25, 1.5, 2]) {
      const area = { width: Math.round(width / scaleFactor), height: Math.round(height / scaleFactor) };
      const display = previewDisplay({ width: 1600, height: 900, scaleFactor }, { enabled: true, size: width + 'x' + height });
      assert.deepEqual(display, area);
      const live = previewDisplay({ ...area, live: true }, { enabled: true, size: '800x600' });
      const preview = bounds(layout, { ...display, x: 0, y: 0 });
      const game = bounds(layout, { ...live, x: -2560, y: 73 });
      assert.deepEqual(game, { ...preview, x: preview.x - 2560, y: preview.y + 73 });
      assert.equal(preview.x + preview.width, area.width);
      assert.equal(preview.y + preview.height, area.height);
    }
  }
});
