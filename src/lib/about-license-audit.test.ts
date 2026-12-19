// Track H — guards the About section and the generated third-party notices against drift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PROJECT_LICENSE_TEXT } from '../features/about/license-text.generated.ts';
import { filterPackages, type ThirdPartyPackage } from '../features/about/third-party-filter.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('About shows the LICENSE file verbatim, and LICENSE is still MIT by nurd0tid', () => {
  const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  assert.equal(PROJECT_LICENSE_TEXT.replace(/\r\n/g, '\n'), license.replace(/\r\n/g, '\n'));
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 nurd0tid/);
});

test('generated license outputs are current with the installed dependency tree', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'license-audit.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('third-party filter matches names and license ids, case-insensitively', () => {
  const pkgs: ThirdPartyPackage[] = [
    { name: 'react', version: '19.2.4', license: 'MIT', classification: 'permissive', repository: '', note: null },
    { name: 'geist', version: '1.7.2', license: 'OFL-1.1', classification: 'weak-copyleft', repository: '', note: null },
  ];
  assert.deepEqual(filterPackages(pkgs, 'ofl').map((p) => p.name), ['geist']);
  assert.deepEqual(filterPackages(pkgs, 'REACT').map((p) => p.name), ['react']);
  assert.equal(filterPackages(pkgs, '  ').length, 2);
  assert.equal(filterPackages(pkgs, 'nothing').length, 0);
});
