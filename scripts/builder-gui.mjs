// What the Builder GUI journeys share: waiting for saves, choosing options, filling fields and adding widgets, all through
// the visible controls. `onDocument` receives each saved app that a step waited for.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const q = JSON.stringify;
export const savedApp = async (project) => JSON.parse(await fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8'));

export function builderGui(driver, project, onDocument) {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused, screenshot } = driver;
  const saved = () => savedApp(project);
  let doc;
  const until = async (predicate, label) => {
    for (const started = Date.now(); Date.now() - started < 15000; await delay(100)) {
      doc = await saved().catch(() => undefined);
      onDocument(doc);
      if (doc && predicate(doc)) {
        await waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved' && !document.querySelector('header button[disabled]:not([aria-label="Undo"]):not([aria-label="Redo"])')`, 'save to finish');
        // The file watcher and React state settle on adjacent Windows frames. Let the rendered
        // row catch up after the durable write before the next journey action targets it.
        await delay(200);
        return;
      }
    }
    throw new Error(`Saved app did not reach: ${label}`);
  };
  const choose = async (label, value, scope = '') => {
    const css = `${scope} select[aria-label=${q(label)}]`;
    if (await evaluate(`Boolean(document.querySelector(${q(css)}))`)) {
      await evaluate(`(() => {
        const select = document.querySelector(${q(css)});
        if (![...select.options].some((option) => option.value === ${q(value)} && !option.disabled)) throw new Error(${q(label)} + ' offers only ' + [...select.options].map((option) => option.value).join(', '));
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${q(value)});
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      return;
    }
    const trigger = `${scope} [data-slot="select-trigger"][aria-label=${q(label)}]`;
    await waitFor(`!!document.querySelector(${q(trigger)})`, `select ${label}`);
    await click(await center(trigger));
    await waitFor(`[role="option"]`, `${label} options`);
    const option = `[role="option"]`;
    await click(await centerOfText(option, value));
    await waitFor(`${q(trigger)} && document.querySelector(${q(trigger)})?.textContent.includes(${q(value)})`, `${label} = ${value}`);
  };
  const enter = async (css, value) => {
    await waitFor(`!!document.querySelector(${q(css)})`, `${css} available`);
    await click(await center(css));
    // A Windows compositor frame can occasionally leave the native input unfocused after a
    // coordinate click even though the click landed. Keep the interaction real, then repair
    // only focus so the next keystrokes cannot be sent to the wrong panel.
    await evaluate(`document.querySelector(${q(css)})?.focus()`);
    await waitFor(`document.activeElement === document.querySelector(${q(css)})`, `${css} focused`);
    await replaceFocused(value);
    await waitFor(`document.querySelector(${q(css)}).value === ${q(value)}`, `${css} = ${value}`);
  };
  const inDialog = (label, value) => enter(`[role="dialog"] [aria-label=${q(label)}]`, value);
  const closed = () => waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed');
  const tap = async (css, text) => click(await centerOfText(css, text));
  const fill = async (label, value, check, scope = '#inspector-actions, #inspector-properties') => {
    const css = scope.split(', ').map((part) => `${part} [aria-label=${q(label)}]`).join(', ');
    await click(await center(css));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === ${q(label)}`, `${label} focused`);
    await replaceFocused(value);
    await evaluate('document.activeElement.blur()');
    await until(check, `${label} = ${value}`);
  };
  const select = async (id) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      await click(await center(`[data-widget-row="${id}"] button[data-row-label]`));
      if (await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute('data-widget-row') === ${q(id)} || !!document.querySelector('[data-widget-row="${id}"] [aria-selected="true"]')`, `${id} selected`, 2500).then(() => true, () => false)) return;
    }
    throw new Error(`Could not select ${id}`);
  };
  const add = async (parentId, query, label, type_) => {
    await select(parentId);
    const before = new Set(Object.keys(doc.widgets));
    await click(await center('[aria-label="Search widgets"]'));
    await evaluate('document.activeElement.select()');
    await type(query);
    await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === ${q(label)}`, `${label} first`);
    await press('Enter');
    await until((d) => Object.entries(d.widgets).some(([id, widget]) => !before.has(id) && widget.type === type_), `${label} added`);
    return Object.keys(doc.widgets).find((id) => !before.has(id) && doc.widgets[id].type === type_);
  };
  const palette = async () => click(await center('[aria-label="Widget palette panel"]'));
  const openApis = async () => { await click(await center('[aria-label="API calls panel"]')); await waitFor(`!!document.querySelector('section[aria-label="API calls"]')`, 'API calls'); };
  /** The open dialog keeps its title and footer in view, scrolls only its fields, and cuts no text off sideways. */
  const dialogFits = async (label) => {
    const problem = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const body = dialog.querySelector('[data-form-body]');
      // Chromium reports the footer and dialog bottom at fractional CSS pixels on Windows;
      // allow the sub-pixel rounding drift while still requiring the controls to be on-screen.
      const inside = (element) => { const a = element.getBoundingClientRect(), b = dialog.getBoundingClientRect(), epsilon = 1; return a.top >= b.top - epsilon && a.bottom <= b.bottom + epsilon && b.top >= -epsilon && b.bottom <= innerHeight + epsilon; };
      if (!body) return 'no scrolling body';
      if (dialog.scrollHeight > dialog.clientHeight + 1 || dialog.scrollWidth > dialog.clientWidth) return 'the whole dialog scrolls';
      if (body.scrollWidth > body.clientWidth) { const wide = [...body.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > body.getBoundingClientRect().right + 1).slice(0, 3).map((e) => e.tagName.toLowerCase() + '[' + (e.getAttribute('aria-label') || e.className.toString().slice(0, 60)) + ']').join(', '); return 'the fields are wider than the dialog (' + body.scrollWidth + ' > ' + body.clientWidth + ': ' + wide + ')'; }
      for (const end of [0, body.scrollHeight]) {
        body.scrollTop = end;
        if (!inside(dialog.querySelector('[data-slot="dialog-title"]'))) return 'the title is out of view';
        if (!inside(dialog.querySelector('[data-slot="dialog-footer"]'))) return 'the footer is out of view';
      }
      body.scrollTop = 0;
      return '';
    })()`);
    assert.equal(problem, '', `${label}: ${problem}`);
  };
  /** A screenshot in the dark and the light theme. */
  const pictures = async (name) => {
    await delay(400);
    await screenshot(name);
    await evaluate(`(() => { const { classList, style } = document.documentElement; classList.replace('dark', 'light'); style.colorScheme = 'light'; return true; })()`);
    await delay(250);
    await screenshot(`${name}-light`);
    await evaluate(`(() => { const { classList, style } = document.documentElement; classList.replace('light', 'dark'); style.colorScheme = 'dark'; return true; })()`);
  };
  const createApp = async (name) => {
    await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
    await click(await center('[aria-label="App name"]'));
    await replaceFocused(name);
    await tap('button', 'Create app');
    await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree');
    await until((d) => d.pages.length === 1, 'created app');
  };
  /** Review and write the generated Dart. */
  const writeDart = async (changed) => {
    await waitFor(`[...document.querySelectorAll('header button')].some((button) => button.textContent.trim() === 'Review Dart changes' && !button.disabled)`, 'review ready');
    await tap('header button', 'Review Dart changes');
    await waitFor(`!!document.querySelector('[aria-label="Changed files"] button[title=${q(changed)}]')`, `${changed} in the review`, 60000);
    // The dialog zooms in for 100 ms, so at first its buttons are not yet where they end up.
    await waitFor(`document.querySelector('[role="dialog"]').getAnimations().length === 0`, 'the dialog at rest');
    await tap('[role="dialog"] button', await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent.trim()).find((text) => text.startsWith('Write '))`));
    await waitFor(`!document.querySelector('[role="dialog"]')`, 'written', 60000);
    await waitFor(`[...document.querySelectorAll('[role="status"]')].some((status) => /Wrote \\d+/.test(status.textContent))`, 'generation report', 60000);
  };
  return { until, choose, enter, inDialog, closed, tap, fill, select, add, palette, openApis, dialogFits, pictures, createApp, writeDart };
}
