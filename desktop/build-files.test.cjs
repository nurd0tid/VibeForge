'use strict';
// Every local module the packaged main and preload scripts load must be listed in package.json build.files;
// a module left out loads in development but is missing from the installed app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('build.files lists every desktop module main.cjs and preload.cjs require', () => {
  const files = require('../package.json').build.files;
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const match of source.matchAll(/require\(\s*['"]\.\/([\w.-]+?)(?:\.cjs)?['"]\s*\)/g)) walk(`${match[1]}.cjs`);
  };
  walk('main.cjs');
  walk('preload.cjs');
  assert.deepEqual([...seen].filter((file) => !files.includes(file)), []);
});
