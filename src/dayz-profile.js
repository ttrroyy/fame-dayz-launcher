const { randomUUID } = require('node:crypto');
const { mkdir, readdir, readFile, rename, rm, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');

const profileFiles = {
  mouse: /^(.+)_settings\.DayZProfile$/iu,
  lean: /^(.+)\.dayz_preset_User\.xml$/iu,
};
const leanInputs = [
  ['UALeanLeftGamepad', 'kQ', 'x1ShoulderLeft'],
  ['UALeanRightGamepad', 'kE', 'x1ShoulderRight'],
];

const leanButton = key => new RegExp(`<btn[ \\t]+name=(["'])${key}\\1[ \\t]*/>`, 'u');

async function readProfiles(folder, username) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const profiles = new Map();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    for (const [key, pattern] of Object.entries(profileFiles)) {
      const prefix = pattern.exec(entry.name)?.[1].toLowerCase();
      if (!prefix) continue;
      if (!profiles.has(prefix)) profiles.set(prefix, {});
      profiles.get(prefix)[key] = entry.name;
    }
  }
  const files = profiles.get(username.toLowerCase()) ??
    (profiles.size === 1 ? profiles.values().next().value : {});
  const result = { ambiguous: !profiles.has(username.toLowerCase()) && profiles.size > 1 };
  for (const [key, name] of Object.entries(files)) {
    const file = path.join(folder, name);
    const info = await stat(file);
    if (info.size > 2 * 1024 * 1024) continue;
    // Latin-1 lets ASCII settings be edited without re-encoding the rest of the file.
    const text = await readFile(file, 'latin1');
    if (key === 'mouse') {
      const matches = [...text.matchAll(/^(?:\xef\xbb\xbf)?[ \t]*mouseSmoothing[ \t]*=[ \t]*([+-]?\d+(?:\.\d+)?)[ \t]*;/gmu)];
      const match = matches.length === 1 && matches[0];
      if (match) {
        const start = match.index + match[0].indexOf(match[1], match[0].indexOf('=') + 1);
        result.mouse = { file, name, text, value: match[1], start, enabled: Number(match[1]) === 0 };
      }
    } else {
      const parts = leanInputs.map(([action, keyboard, controller], index) => {
        const pattern = new RegExp(
          `^([ \\t]*<input[ \\t]+name=["']${action}["'][ \\t]*>)([\\s\\S]*?)(</input[ \\t]*>)`, 'gmu');
        const matches = [...text.matchAll(pattern)];
        const match = matches.length === 1 && matches[0];
        if (!match || /<input\b/u.test(match[2])) return null;
        const body = match[2];
        const enabled = leanButton(keyboard).test(body);
        return { start: match.index + match[1].length, body, enabled, keyboard, controller, index };
      });
      if (parts.every(Boolean)) result.lean = { file, name, text, parts, enabled: parts.every(part => part.enabled) };
    }
  }
  return result;
}

function profileState({ lean, mouse, ambiguous }) {
  return { lean: lean?.enabled ?? null, mouse: mouse?.enabled ?? null, ambiguous };
}

async function replaceFile(file, contents, encoding) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, contents, { encoding, flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

function patchLean(profile, enabled, original) {
  let text = profile.text;
  for (const part of [...profile.parts].sort((a, b) => b.start - a.start)) {
    if (part.enabled === enabled) continue;
    let body;
    if (enabled) {
      const leading = /^\s*/u.exec(part.body)[0];
      const trailing = /\s*$/u.exec(part.body)[0];
      body = leading + `<btn name="${part.keyboard}" />` + trailing;
    } else {
      const prior = Array.isArray(original) ? original[part.index] : null;
      const button = leanButton(part.keyboard);
      if (typeof prior === 'string' && button.exec(part.body)?.[0] === part.body.trim()) body = prior;
      else {
        const hasController = leanButton(part.controller).test(part.body);
        body = part.body.replace(button, match => hasController ? '' : match.replace(part.keyboard, part.controller));
      }
    }
    text = text.slice(0, part.start) + body + text.slice(part.start + part.body.length);
  }
  return text;
}

async function saveProfileControls(folder, username, backupFile, desired, saveSettings) {
  const keys = Object.keys(profileFiles).filter(key => typeof desired?.[key] === 'boolean');
  if (!keys.length) return saveSettings();
  const profiles = await readProfiles(folder, username);
  const backup = await readFile(backupFile, 'utf8').then(JSON.parse).catch(error => {
    // A damaged backup only loses the previous values; it must not block the settings.
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }) ?? {};
  const changes = [];
  for (const key of keys) {
    const profile = profiles[key];
    if (!profile) throw new Error('Не удалось найти нужный профиль в папке «Документы → DayZ».');
    const enabled = desired[key];
    if (profile.enabled === enabled) continue;
    const original = backup[profile.name];
    let updated;
    if (key === 'mouse') {
      const value = enabled ? '0' : typeof original === 'string' && /^[+-]?\d+(?:\.\d+)?$/u.test(original) && Number(original) !== 0 ? original : '1';
      updated = profile.text.slice(0, profile.start) + value + profile.text.slice(profile.start + profile.value.length);
      if (enabled) backup[profile.name] = profile.value;
    } else {
      updated = patchLean(profile, enabled, original);
      if (enabled) backup[profile.name] = profile.parts.map(part => part.enabled ? null : part.body);
    }
    changes.push({ ...profile, updated });
  }
  if (!changes.length) return saveSettings();
  await mkdir(path.dirname(backupFile), { recursive: true });
  await replaceFile(backupFile, JSON.stringify(backup), 'utf8');
  const applied = [];
  try {
    for (const change of changes) {
      if (await readFile(change.file, 'latin1') !== change.text) {
        throw new Error('Профиль DayZ изменился. Откройте настройки заново и повторите.');
      }
      await replaceFile(change.file, change.updated, 'latin1');
      applied.push(change);
    }
    return await saveSettings();
  } catch (error) {
    for (const change of applied.reverse()) {
      if (await readFile(change.file, 'latin1') === change.updated) await replaceFile(change.file, change.text, 'latin1');
    }
    throw error;
  }
}

module.exports = { readProfiles, profileState, saveProfileControls };
