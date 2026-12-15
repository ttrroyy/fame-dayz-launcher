function showKillfeedEmbeds(document, aliases, icons, language, alignLatestMessages) {
  const messagesSelector = '[class*="Chat_messages__"]';
  const clock = new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
  const calendar = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  const relativeDay = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  const day = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  const botLabel = { ru: 'БОТ', uk: 'БОТ', en: 'BOT' }[language] || 'BOT';

  const needed = new Set();
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  function symbols(value) {
    if (!/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(value)) return [{ type: 'text', content: value }];
    const parts = [];
    let text = '';
    for (const { segment } of segments.segment(value)) {
      const key = segment.includes('\u200d') ? segment : segment.replace(/\ufe0f/gu, '');
      if (segment === '⚔') text += '⚔\ufe0e';
      else if (icons[key] === null) {
        needed.add(key);
        text += segment;
      } else if (Object.hasOwn(icons, key)) {
        if (text) parts.push({ type: 'text', content: text });
        text = '';
        parts.push({ type: 'emoji', alt: segment, src: icons[key] });
      } else text += segment;
    }
    if (text) parts.push({ type: 'text', content: text });
    return parts;
  }

  function formatText(nodes) {
    let changed = false;
    const updated = nodes.flatMap(node => {
      if (node?.type === 'text' && typeof node.content === 'string') {
        const parts = symbols(node.content.replace(/:([\w+-]+):/gu, (token, alias) =>
          Object.hasOwn(aliases, alias) ? aliases[alias] : token));
        if (parts.length === 1 && parts[0].content === node.content) return node;
        changed = true;
        return parts;
      }
      if (Array.isArray(node?.content)) {
        const content = formatText(node.content);
        if (content !== node.content) {
          changed = true;
          return { ...node, content };
        }
      }
      return node;
    });
    return changed ? updated : nodes;
  }

  function parsed(value) {
    if (typeof value !== 'string') return [];
    return value.slice(0, 4000).split(/(\*\*[^\n]+?\*\*|__[^\n]+?__|<a?:[\w-]+:\d{17,20}>|:[\w+-]+:)/gu)
      .filter(Boolean).flatMap(part => {
        const bold = /^(\*\*|__)(.+)\1$/u.exec(part);
        if (bold) return { type: 'strong', content: parsed(bold[2]) };
        const custom = /^<(a?):([\w-]+):(\d{17,20})>$/u.exec(part);
        if (custom) {
          return { type: 'emoji', alt: ':' + custom[2] + ':',
            src: 'https://cdn.discordapp.com/emojis/' + custom[3] + '.webp?size=32' + (custom[1] ? '&animated=true' : '') };
        }
        const shortcode = /^:([\w+-]+):$/u.exec(part);
        const emoji = shortcode && Object.hasOwn(aliases, shortcode[1]) ? aliases[shortcode[1]] : part;
        return symbols(emoji);
      });
  }

  // Discord displays a field's name above its value. Some bots also flatten
  // a complete kill card into one description, without the header newline.
  function cardRows(value, heading = false) {
    if (typeof value !== 'string') return [];
    return value.slice(0, 4000).split(/\r\n?|\n|\u2028|\u2029/u).flatMap(line => {
      const match = /^(.+?(?:⚔[\ufe0e\ufe0f]?|:crossed_swords:)(?:\*\*|__)?)[ \t]*(?=(?:👤|:bust_in_silhouette:))/u.exec(line);
      const label = match ? match[1] : line;
      const content = parsed(label);
      const title = heading || match || /^(?:\*\*|__)?(?:⚔|:crossed_swords:)/u.test(label);
      const row = title && content.length ? [{ type: 'strong', content }] : content;
      return match ? [row, parsed(line.slice(match[0].length))] : [row];
    });
  }

  function cardsFor(message) {
    if (message.blocked || !Array.isArray(message.embeds)) return [];
    return message.embeds.slice(0, 10).flatMap(embed => {
      if (!embed || (embed.type && embed.type !== 'rich')) return [];
      const fields = Array.isArray(embed.fields) ? embed.fields.slice(0, 25) : [];
      const footer = parsed(embed.footer?.text);
      const footerIcon = embed.footer?.proxy_icon_url || embed.footer?.icon_url;
      if (typeof footerIcon === 'string' && /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//u.test(footerIcon)) {
        footer.unshift({ type: 'emoji', alt: '', src: footerIcon }, { type: 'text', content: ' ' });
      }
      if (embed.timestamp) {
        const timestamp = new Date(embed.timestamp);
        if (Number.isFinite(timestamp.getTime())) {
          const offset = day(timestamp) - day(new Date());
          const date = offset === 0 || offset === -1 ? relativeDay.format(offset, 'day') : calendar.format(timestamp);
          const time = clock.format(timestamp);
          const label = { ru: date + ', в ' + time, uk: date + ', о ' + time, en: date + ' at ' + time }[language] || date + ', ' + time;
          footer.push({ type: 'text', content: (footer.length ? ' • ' : '') + label[0].toLocaleUpperCase(language) + label.slice(1) });
        }
      }
      const rows = [
        ...cardRows(embed.title, true),
        ...cardRows(embed.description),
        ...fields.flatMap(field => {
          const label = typeof field?.name === 'string' ? field.name : '';
          const value = typeof field?.value === 'string' ? field.value : '';
          if (/(?:⚔|:crossed_swords:)/u.test(label) || /[\r\n]/u.test(value) ||
              /^(?:👤|:bust_in_silhouette:)/u.test(value)) {
            return [...cardRows(label, true), ...cardRows(value)];
          }
          return cardRows([label, value].filter(Boolean).join(' '));
        }),
      ].filter(line => line.length);
      if (!rows.length && !footer.length) return [];
      const color = Number.isInteger(embed.color) && embed.color >= 0 && embed.color <= 0xffffff
        ? '#' + embed.color.toString(16).padStart(6, '0') : undefined;
      return [{ rows, footer, color }];
    });
  }

  function attachRenderer() {
    const list = document.querySelector(messagesSelector);
    if (!list) return false;
    // shortcut: the published widget has no embed rendering API, so adapt its current Chat component.
    const key = Object.keys(list).find(property => property.startsWith('__reactFiber$'));
    for (let fiber = key && list[key]; fiber; fiber = fiber.return) {
      const chat = fiber.stateNode;
      if (chat?.messageContainer !== list || !Array.isArray(chat.state?.messages) ||
          typeof chat.renderMessage !== 'function' || typeof chat.forceUpdate !== 'function') continue;
      if (document.defaultView) document.defaultView.fdzlIcons = {
        needed: () => [...needed].slice(0, 64),
        applyBatch(entries) {
          for (const [key, src] of entries) {
            if (needed.delete(key)) icons[key] = src;
          }
          chat.forceUpdate();
        },
      };
      list.addEventListener('error', event => {
        const image = event.target;
        if (image.tagName === 'IMG' && !image.classList.contains('fdzl-killfeed-avatar')) {
          image.style.display = 'none';
          if (image.alt && !image.dataset.fallback) {
            image.dataset.fallback = 'true';
            image.after(document.createTextNode(image.alt));
          }
        }
      }, true);
      const render = chat.renderMessage;
      let following = true;
      let alignedTop;
      function align() {
        alignedTop = alignLatestMessages(list);
      }
      list.tabIndex = -1;
      list.addEventListener('scroll', () => {
        if (document.documentElement.classList.contains('fdzl-killfeed-reading')) {
          const previous = following;
          following = (following && Math.abs(alignedTop - list.scrollTop) <= 1) ||
            list.scrollHeight - list.clientHeight - list.scrollTop <= 2;
          if (following && !previous) align();
        }
      });
      if (document.defaultView?.ResizeObserver) {
        new document.defaultView.ResizeObserver(() => { if (following) align(); }).observe(list);
      }
      chat.getSnapshotBeforeUpdate = function () {
        if (following) return null;
        const top = list.scrollTop;
        const entry = [...list.children].find(row => row.offsetTop + row.offsetHeight > top && row.offsetHeight);
        return { top, anchor: entry?.dataset.fdzlMessage, offset: entry ? entry.offsetTop - top : 0 };
      };
      // The widget normally jumps to the end and trims to 20 on every update.
      chat.componentDidUpdate = function (_previousProps, _previousState, snapshot) {
        if (following) align();
        else if (snapshot) {
          const entry = [...list.children].find(row => row.dataset.fdzlMessage === snapshot.anchor);
          const top = entry ? entry.offsetTop - snapshot.offset : snapshot.anchor ? 0 : snapshot.top;
          if (Math.abs(list.scrollTop - top) > 1) list.scrollTop = top;
        }
        if (this.state.messages.length > 200) this.setState({ messages: this.state.messages.slice(-200) });
      };
      function excerpt(item) {
        if (!item || item.blocked) return '';
        const value = item.content || item.embeds?.[0]?.title || item.embeds?.[0]?.description;
        return typeof value === 'string' ? value.slice(0, 240) : '';
      }

      chat.renderMessage = function (message) {
        const cards = cardsFor(message);
        const hasText = typeof message.content === 'string' && Boolean(message.content.trim());
        const entry = cards.length && !hasText ? { ...message, content: ' ', content_parsed: [] }
          : hasText && Array.isArray(message.content_parsed)
            ? { ...message, content_parsed: formatText(message.content_parsed) } : message;
        const result = render.call(this, entry);
        if (!Array.isArray(result?.props?.children) || message.blocked) return result;
        const [time, name, body] = result.props.children;
        if (!time?.props || !name?.props || !body?.props) return result;
        const author = message.author;
        const cdn = 'https://cdn.discordapp.com';
        let avatar;
        if (/^\d{17,20}$/u.test(author?.id)) {
          const src = /^(?:a_)?[0-9a-f]{32}$/u.test(author.avatar)
            ? cdn + '/avatars/' + author.id + '/' + author.avatar + '.webp?size=32'
            : cdn + '/embed/avatars/' + (author.discriminator && author.discriminator !== '0'
              ? Number(author.discriminator) % 5 : Number((BigInt(author.id) >> 22n) % 6n)) + '.png';
          const image = this.contentParser({ type: 'emoji', alt: '', src });
          avatar = { ...image, key: 'avatar', props: { ...image.props, className: 'fdzl-killfeed-avatar', width: 24, height: 24 } };
        }
        const timestamp = new Date(message.timestamp);
        const updatedTime = Number.isFinite(timestamp.getTime()) ? { ...time, props: { ...time.props, children: clock.format(timestamp) } } : time;
        const badge = author?.bot ? { ...name, key: 'badge', props: { className: 'fdzl-killfeed-bot', children: botLabel } } : null;
        const nameText = { ...name, key: 'author', props: { className: 'fdzl-killfeed-author', children: name.props.children } };
        const updatedName = { ...name, props: { ...name.props, children: [nameText, badge] } };
        const formattedCards = cards.map(({ rows, footer, color }, index) => {
          const lines = rows.map((row, i) => ({ ...body, key: 'line-' + i, props: {
            className: 'fdzl-card-line', children: this.contentParser(row),
          } }));
          const footerNode = footer.length ? { ...body, key: 'footer', props: { ...body.props,
            className: 'fdzl-killfeed-footer', style: undefined, children: this.contentParser(footer) } } : null;
          return { ...body, key: 'card-' + index, props: { ...body.props,
            className: body.props.className + ' fdzl-killfeed-card',
            style: { '--fdzl-card-accent': color },
            children: [...lines, footerNode],
          } };
        });
        const messages = this.state.messages;
        const ref = message.message_reference?.message_id;
        const parent = message.referenced_message || (ref && messages.find(item => item.id === ref));
        const snippet = excerpt(parent);
        const quote = snippet ? { ...body, key: 'quote', props: {
          className: 'fdzl-reply',
          children: this.contentParser(parsed((parent.author?.username || '') + '  ' + snippet)),
        } } : null;
        const thread = message.thread;
        const replies = thread?.id ? messages.filter(item => item.channel_id === thread.id && !item.blocked) : [];
        const last = replies.at(-1) || thread?.last_message;
        const count = Math.max(replies.length, Number(thread?.message_count) || 0);
        const unit = { ru: { one: 'сообщение', few: 'сообщения', many: 'сообщений', other: 'сообщений' },
          uk: { one: 'повідомлення', few: 'повідомлення', many: 'повідомлень', other: 'повідомлень' },
          en: { one: 'message', other: 'messages' } }[language];
        const suffix = count ? '  ' + count + ' ' + unit[new Intl.PluralRules(language).select(count)] + ' ›' : '';
        const summary = thread && (count || thread.name) ? { ...body, key: 'thread', props: {
          className: 'fdzl-thread',
          children: [
            { ...name, key: 'caption', props: { className: 'fdzl-thread-title',
              children: ({ ru: 'Ветка', uk: 'Гілка', en: 'Thread' }[language] || 'Thread') + suffix } },
            this.contentParser(parsed(excerpt(last) ? (last.author?.username || '') + '  ' + excerpt(last) : thread.name)),
          ],
        } } : null;
        return { ...result, props: { ...result.props,
          className: result.props.className + (avatar ? ' fdzl-killfeed-with-avatar' : '') +
            (quote ? ' fdzl-has-reply' : ''),
          'data-fdzl-message': message.id,
          children: [avatar, updatedTime, updatedName, hasText ? body : null, ...formattedCards, quote, summary],
        } };
      };
      chat.forceUpdate();
      return true;
    }
    return false;
  }

  if (attachRenderer()) return;
  const observer = new document.defaultView.MutationObserver(() => {
    if (attachRenderer()) observer.disconnect();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.defaultView.setTimeout(() => observer.disconnect(), 10000);
}

module.exports = showKillfeedEmbeds;
