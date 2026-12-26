import assert from 'node:assert/strict';
import test from 'node:test';
import { commandForKey, commandLabels, shortcutLabel, toolForKey, type DesignCommand } from './design-commands.ts';
import { shortcuts } from './design-shortcuts.ts';

/** The key event a shown shortcut stands for. */
function press(shown: string) {
  let rest = shown;
  const take = (...marks: string[]) => marks.some((mark) => { if (!rest.startsWith(mark) || rest.length === mark.length) return false; rest = rest.slice(mark.length); return true; });
  const held = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
  for (let found = true; found;) {
    found = false;
    for (const [name, ...marks] of [['shiftKey', '⇧', 'Shift+'], ['altKey', '⌥', 'Alt+'], ['ctrlKey', '⌃', 'Ctrl+'], ['metaKey', '⌘']] as const) if (take(...marks)) { held[name] = true; found = true; }
  }
  const key = ({ '⌫': 'Backspace', Esc: 'Escape', '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown' } as Record<string, string>)[rest] ?? (rest.length === 1 && !held.shiftKey ? rest.toLowerCase() : rest);
  const code = /^[A-Za-z]$/.test(rest) ? `Key${rest.toUpperCase()}` : /^\d$/.test(rest) ? `Digit${rest}` : ({ '[': 'BracketLeft', ']': 'BracketRight' } as Record<string, string>)[rest];
  return { key, code, ...held };
}

for (const platform of ['mac', 'other'] as const) {
  test(`shortcut inventory (${platform}): every listed command and tool runs from its keys, and no two actions share them`, () => {
    const mac = platform === 'mac';
    const used = new Map<string, string>();
    for (const shortcut of shortcuts) {
      const event = press(shortcut[platform]);
      const ran = commandForKey(event, mac)?.command;
      const tool = ran ? undefined : toolForKey(event);
      if (shortcut.command) assert.equal(ran, shortcut.command, `${shortcut[platform]} runs ${shortcut.label}`);
      else if (shortcut.tool) assert.equal(tool, shortcut.tool, `${shortcut[platform]} picks ${shortcut.label}`);
      // Actions handled elsewhere must not be taken by a command or tool first, unless they apply in their own mode.
      else if (!shortcut.when) assert.deepEqual([ran, tool], [undefined, undefined], `${shortcut[platform]} is free for ${shortcut.label}`);
      if (/while|one vector/.test(shortcut.when ?? '')) continue;
      const combination = JSON.stringify([event.key.toLowerCase(), event.shiftKey, event.altKey, event.ctrlKey, event.metaKey]);
      assert.equal(used.get(combination), undefined, `${shortcut[platform]} is used by ${used.get(combination)} and ${shortcut.label}`);
      used.set(combination, shortcut.label);
    }
  });
}

test('shortcut inventory: every command with a shortcut is listed once', () => {
  const listed = shortcuts.flatMap((shortcut) => shortcut.command ?? []);
  assert.equal(new Set(listed).size, listed.length);
  const missing = (Object.keys(commandLabels) as DesignCommand[]).filter((command) => (shortcutLabel(command, true) || command.startsWith('nudge')) && !listed.includes(command));
  assert.deepEqual(missing, []);
});

test('Ctrl+Shift+O toggles outline mode on Windows and macOS', () => {
  const event = { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
  assert.deepEqual(commandForKey(event, false), { command: 'toggleOutlineMode' });
  assert.deepEqual(commandForKey(event, true), { command: 'toggleOutlineMode' });
});
