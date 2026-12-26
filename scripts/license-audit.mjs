#!/usr/bin/env node
// Track H — reproducible, offline third-party license audit.
//
// Walks the installed production dependency graph on disk (no network, no pnpm CLI):
//   1. Web/server runtime: root package.json `dependencies`, followed transitively.
//   2. Desktop main process: desktop/package.json `dependencies` (desktop/node_modules).
//   3. Electron runtime: shipped as the app binary although it is a devDependency.
//   4. Rust visual core: crates/visual-core/Cargo.lock (license read from the local
//      cargo registry cache when present; otherwise recorded as unverified).
//
// Outputs (all deterministic; sorted; no timestamps unless --stamp):
//   THIRD_PARTY_NOTICES.md
//   src/features/about/third-party.generated.json   (list for the in-app About dialog)
//   src/features/about/third-party-texts.generated.json (deduplicated license texts, lazy-loaded)
//   src/features/about/license-text.generated.ts    (the project LICENSE, verbatim)
//   docs/overview/evidence/acceptance/license-audit/license-audit.json
//
// Usage: node scripts/license-audit.mjs            # write outputs
//        node scripts/license-audit.mjs --check    # exit 1 if outputs are stale or a
//                                                  # strong-copyleft/unknown license appears
//                                                  # without a reviewed note below.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');

// Reviewed notes for packages whose license needs a human explanation. Keep short and factual.
const REVIEWED = {
  geist: 'Font files under SIL OFL 1.1. OFL permits bundling and redistribution with software; the fonts may not be sold on their own and Reserved Font Names apply to modified fonts.',
  '@fontsource/inter': 'Package code MIT; the Inter font files are SIL OFL 1.1 (see the package LICENSE).',
  'material-icon-theme': 'MIT. Some icons depict third-party logos; those marks remain their owners’ trademarks.',
  'caniuse-lite': 'CC-BY-4.0 data. Attribution is satisfied by this notice.',
  'axe-core': 'MPL-2.0 (file-level copyleft): modified MPL files must stay MPL; unmodified use in a larger work is allowed.',
  'lightningcss': 'MPL-2.0 (file-level copyleft). Build-time CSS tool; unmodified.',
  'lightningcss-darwin-x64': 'MPL-2.0 (file-level copyleft). Build-time CSS tool binary; unmodified.',
  'lightningcss-darwin-arm64': 'MPL-2.0 (file-level copyleft). Build-time CSS tool binary; unmodified.',
  '@img/sharp-libvips-darwin-x64': 'LGPL-3.0-or-later native library (libvips), dynamically loaded by sharp. Shipping it requires offering the LGPL source and allowing relinking; see the integrator note in the audit report.',
  '@img/sharp-libvips-darwin-arm64': 'LGPL-3.0-or-later native library (libvips), dynamically loaded by sharp. See the integrator note in the audit report.',
};

const PERMISSIVE = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0', 'Python-2.0', 'Zlib', 'CC-BY-4.0', 'CC-BY-3.0', 'WTFPL', 'Unicode-3.0', 'Unicode-DFS-2016']);
const WEAK_COPYLEFT = /^(MPL-|LGPL-|EPL-|OFL-|CC-BY-SA-|CDDL-)/;
const STRONG_COPYLEFT = /^(GPL-|AGPL-|SSPL|EUPL-|OSL-)/;

const ALIASES = new Map(Object.entries({
  'SIL OPEN FONT LICENSE': 'OFL-1.1', 'OFL': 'OFL-1.1', 'APACHE 2.0': 'Apache-2.0', 'APACHE-2': 'Apache-2.0',
  'APACHE LICENSE 2.0': 'Apache-2.0', 'BSD': 'BSD-3-Clause', 'MIT LICENSE': 'MIT', 'THE MIT LICENSE': 'MIT',
  'MIT/X11': 'MIT', 'ISC LICENSE': 'ISC', 'PUBLIC DOMAIN': 'Unlicense',
}));

function normalizeId(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim().replace(/^\((.*)\)$/, '$1');
  return ALIASES.get(trimmed.toUpperCase()) || trimmed;
}

function classifyAtom(id) {
  if (PERMISSIVE.has(id)) return 'permissive';
  if (STRONG_COPYLEFT.test(id)) return 'strong-copyleft';
  if (WEAK_COPYLEFT.test(id)) return 'weak-copyleft';
  return 'unknown';
}
const RANK = { permissive: 0, 'weak-copyleft': 1, unknown: 2, 'strong-copyleft': 3 };

// SPDX expression: OR -> the most permissive choice; AND -> the most restrictive.
function classifyLicense(expr) {
  if (!expr) return 'unknown';
  const clean = String(expr).replace(/[()]/g, ' ').trim();
  const ors = clean.split(/\s+OR\s+/i);
  let best = 'strong-copyleft';
  for (const alt of ors) {
    let worst = 'permissive';
    for (const atom of alt.split(/\s+AND\s+/i)) {
      const id = normalizeId(atom.replace(/\s+WITH\s+.*/i, '').replace(/\+$/, ''));
      const c = classifyAtom(id);
      if (RANK[c] > RANK[worst]) worst = c;
    }
    if (RANK[worst] < RANK[best]) best = worst;
  }
  return best;
}

function guessFromText(text) {
  const head = text.slice(0, 1200);
  if (/Permission is hereby granted, free of charge/i.test(head)) return 'MIT';
  if (/Apache License[\s\S]{0,40}Version 2\.0/i.test(head)) return 'Apache-2.0';
  if (/Permission to use, copy, modify, and\/or distribute this software for any/i.test(head)) return 'ISC';
  if (/SIL OPEN FONT LICENSE/i.test(head)) return 'OFL-1.1';
  if (/Redistribution and use in source and binary forms/i.test(head)) return /Neither the name/i.test(text) ? 'BSD-3-Clause' : 'BSD-2-Clause';
  return null;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function licenseFiles(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => /^(licen[cs]e|copying|notice)([.-].*)?$/i.test(n)).sort();
}

function repoUrl(pkg) {
  let r = pkg.repository;
  if (r && typeof r === 'object') r = r.url;
  if (typeof r !== 'string' || !r) return pkg.homepage || '';
  r = r.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://');
  if (/^[\w.-]+\/[\w.-]+$/.test(r)) r = `https://github.com/${r}`;
  if (/^github:/.test(r)) r = `https://github.com/${r.slice(7)}`;
  return r;
}

function packageLicense(pkg, dir) {
  let declared = pkg.license;
  if (declared && typeof declared === 'object') declared = declared.type;
  if (!declared && Array.isArray(pkg.licenses)) declared = pkg.licenses.map((l) => (typeof l === 'string' ? l : l.type)).join(' OR ');
  const files = licenseFiles(dir);
  let text = '';
  for (const f of files) {
    try { if (fs.statSync(path.join(dir, f)).isFile()) { text = fs.readFileSync(path.join(dir, f), 'utf8'); break; } } catch { /* unreadable */ }
  }
  let license = normalizeId(declared);
  let source = 'package.json';
  if (!license || /^SEE LICEN[CS]E IN/i.test(license) || license === 'UNLICENSED') {
    const guessed = text ? guessFromText(text) : null;
    if (guessed) { license = guessed; source = `detected from ${files[0]}`; }
    else if (!license) { license = 'UNKNOWN'; source = 'none'; }
  }
  return { license, source, files, text };
}

// Node module resolution from a package's real directory (works with pnpm's symlinked store).
function resolveDep(fromDir, name, fallbacks) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.basename(dir) === 'node_modules' ? path.join(dir, name) : path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const fb of fallbacks) {
    const candidate = path.join(fb, name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
  }
  return null;
}

function walk(scope, projectDir, seeds, registry, unresolved) {
  const fallbacks = [path.join(projectDir, 'node_modules', '.pnpm', 'node_modules')];
  const queue = seeds.map((name) => ({ name, from: projectDir, optional: false, via: '(direct)' }));
  const seen = new Set();
  while (queue.length) {
    const { name, from, optional, via } = queue.shift();
    const dir = resolveDep(from, name, fallbacks);
    if (!dir) { if (!optional) unresolved.push({ scope, name, via }); continue; }
    if (seen.has(dir)) continue;
    seen.add(dir);
    const pkg = readJson(path.join(dir, 'package.json'));
    if (!pkg || !pkg.name) continue;
    const key = `${pkg.name}@${pkg.version}`;
    if (!registry.has(key)) {
      const lic = packageLicense(pkg, dir);
      registry.set(key, { name: pkg.name, version: pkg.version, license: lic.license, licenseSource: lic.source, licenseFiles: lic.files, text: lic.text, repository: repoUrl(pkg), scopes: new Set(), direct: false });
    }
    const entry = registry.get(key);
    entry.scopes.add(scope);
    if (via === '(direct)') entry.direct = true;
    for (const dep of Object.keys(pkg.dependencies || {})) queue.push({ name: dep, from: dir, optional: false, via: pkg.name });
    for (const dep of Object.keys(pkg.optionalDependencies || {})) queue.push({ name: dep, from: dir, optional: true, via: pkg.name });
    for (const dep of Object.keys(pkg.peerDependencies || {})) {
      const meta = pkg.peerDependenciesMeta?.[dep];
      queue.push({ name: dep, from: dir, optional: true, via: pkg.name, peerOptional: Boolean(meta?.optional) });
    }
  }
}

function parseCargoLock(file) {
  if (!fs.existsSync(file)) return [];
  const crates = [];
  let cur = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '[[package]]') { cur = {}; crates.push(cur); continue; }
    const m = line.match(/^(name|version|source) = "(.*)"$/);
    if (cur && m) cur[m[1]] = m[2];
  }
  return crates;
}

function cargoRegistryLicense(name, version) {
  const base = path.join(process.env.CARGO_HOME || path.join(os.homedir(), '.cargo'), 'registry', 'src');
  let indexes = [];
  try { indexes = fs.readdirSync(base); } catch { return null; }
  for (const idx of indexes) {
    const toml = path.join(base, idx, `${name}-${version}`, 'Cargo.toml');
    if (!fs.existsSync(toml)) continue;
    const m = fs.readFileSync(toml, 'utf8').match(/^license\s*=\s*"(.*)"/m);
    if (m) return m[1];
  }
  return null;
}

/**
 * The licence already verified for this exact crate version. A published version never changes, so a machine without
 * the cargo registry keeps the recorded answer instead of downgrading it to unverified.
 */
function recordedCrateLicense(name, version) {
  try {
    const recorded = JSON.parse(fs.readFileSync(path.join(root, 'src', 'features', 'about', 'third-party.generated.json'), 'utf8'));
    const crate = JSON.stringify(recorded).includes(name) && findCrate(recorded, name, version);
    return crate && !crate.license.startsWith('UNVERIFIED') ? crate.license : null;
  } catch { return null; }
}

function findCrate(value, name, version) {
  if (!value || typeof value !== 'object') return null;
  if (value.name === name && value.version === version && typeof value.license === 'string') return value;
  for (const child of Object.values(value)) { const found = findCrate(child, name, version); if (found) return found; }
  return null;
}

function rel(p) { return path.relative(root, p).split(path.sep).join('/'); }

function build() {
  const registry = new Map();
  const unresolved = [];
  const rootPkg = readJson(path.join(root, 'package.json'));
  walk('web-server', root, Object.keys(rootPkg.dependencies || {}).sort(), registry, unresolved);
  const desktopPkg = readJson(path.join(root, 'desktop', 'package.json'));
  if (desktopPkg) walk('desktop-main', path.join(root, 'desktop'), Object.keys(desktopPkg.dependencies || {}).sort(), registry, unresolved);
  // Electron is a devDependency but its binary is the shipped runtime.
  const electronDir = resolveDep(root, 'electron', []);
  if (electronDir) {
    const pkg = readJson(path.join(electronDir, 'package.json'));
    const lic = packageLicense(pkg, electronDir);
    const key = `${pkg.name}@${pkg.version}`;
    const entry = registry.get(key) || { name: pkg.name, version: pkg.version, license: lic.license, licenseSource: lic.source, licenseFiles: lic.files, text: lic.text, repository: repoUrl(pkg), scopes: new Set(), direct: true };
    entry.scopes.add('electron-runtime');
    entry.note = 'Shipped runtime. The packaged app also carries Chromium and other component notices in LICENSES.chromium.html next to the Electron framework.';
    registry.set(key, entry);
  }

  const npm = [...registry.values()].map((e) => {
    const classification = classifyLicense(e.license);
    return {
      name: e.name, version: e.version, license: e.license, classification,
      licenseSource: e.licenseSource, licenseFiles: e.licenseFiles, repository: e.repository,
      scopes: [...e.scopes].sort(), direct: e.direct,
      note: e.note || REVIEWED[e.name] || null,
      text: e.text,
    };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

  const crates = parseCargoLock(path.join(root, 'crates', 'visual-core', 'Cargo.lock')).map((c) => {
    const local = !c.source;
    let license = null;
    let licenseSource = 'unverified';
    if (local) {
      const toml = path.join(root, 'crates', 'visual-core', 'Cargo.toml');
      const m = fs.readFileSync(toml, 'utf8').match(/^license\s*=\s*"(.*)"/m);
      license = m ? m[1] : null;
      licenseSource = 'crates/visual-core/Cargo.toml';
    } else {
      license = cargoRegistryLicense(c.name, c.version) ?? recordedCrateLicense(c.name, c.version);
      if (license) licenseSource = 'local cargo registry Cargo.toml';
    }
    return { name: c.name, version: c.version, source: c.source || 'path (this repository)', license: license || 'UNVERIFIED-OFFLINE', licenseSource, classification: license ? classifyLicense(license) : 'unknown', first_party: local };
  }).sort((a, b) => a.name.localeCompare(b.name));

  return { npm, crates, unresolved, rootPkg };
}

function md(s) { return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' '); }

function renderNotices({ npm, crates }) {
  const thirdParty = npm.filter((p) => p.name !== 'vibeforge');
  const groups = new Map();
  for (const p of thirdParty) {
    const text = p.text.trim();
    if (!text) continue;
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text).push(`${p.name}@${p.version}`);
  }
  const counts = {};
  for (const p of thirdParty) counts[p.classification] = (counts[p.classification] || 0) + 1;
  const lines = [];
  lines.push('# Third-Party Notices');
  lines.push('');
  lines.push('VibeForge is Copyright (c) 2026 nurd0tid (Muhamad Nur) and released under the [MIT License](LICENSE). It includes the third-party software listed below, each under its own license. The original copyright and license notices of each package are reproduced in the second part of this file.');
  lines.push('');
  lines.push('This file is generated by `node scripts/license-audit.mjs` from the dependency tree installed on disk. Do not edit it by hand; rerun the script after changing dependencies. `node scripts/license-audit.mjs --check` fails when it is stale.');
  lines.push('');
  lines.push(`Scope: production dependencies of the web/server runtime (\`package.json\` dependencies), the desktop main process (\`desktop/package.json\`), the Electron runtime, and the Rust visual core (\`crates/visual-core/Cargo.lock\`). Development-only tools are not shipped and are not listed. Counts: ${thirdParty.length} npm packages (${Object.entries(counts).sort().map(([k, v]) => `${v} ${k}`).join(', ')}), ${crates.length} Rust crates.`);
  lines.push('');
  lines.push('This notice is informational and is not legal advice.');
  lines.push('');
  lines.push('## npm packages');
  lines.push('');
  lines.push('| Package | Version | License | Class | Repository | Notes |');
  lines.push('|---|---|---|---|---|---|');
  for (const p of thirdParty) {
    lines.push(`| ${md(p.name)} | ${md(p.version)} | ${md(p.license)} | ${p.classification} | ${p.repository ? md(p.repository) : '—'} | ${md([p.licenseSource !== 'package.json' ? `license ${p.licenseSource}` : '', p.text ? '' : 'no license file in package', p.note || ''].filter(Boolean).join('; ')) || ''} |`);
  }
  lines.push('');
  lines.push('## Rust crates (visual core)');
  lines.push('');
  lines.push('| Crate | Version | License | Source |');
  lines.push('|---|---|---|---|');
  for (const c of crates) lines.push(`| ${md(c.name)} | ${md(c.version)} | ${md(c.license)} | ${md(c.licenseSource === 'unverified' ? 'not verifiable offline: run `cargo metadata --format-version 1 --manifest-path crates/visual-core/Cargo.toml` and record the `license` field' : c.licenseSource)} |`);
  lines.push('');
  lines.push('## License texts');
  lines.push('');
  lines.push('Identical texts are printed once, followed by every package that carries them.');
  lines.push('');
  const sorted = [...groups.entries()].sort((a, b) => a[1][0].localeCompare(b[1][0]));
  for (const [text, pkgs] of sorted) {
    lines.push(`### ${pkgs.slice(0, 3).join(', ')}${pkgs.length > 3 ? ` and ${pkgs.length - 3} more` : ''}`);
    lines.push('');
    lines.push(`Applies to: ${pkgs.join(', ')}`);
    lines.push('');
    lines.push('```text');
    lines.push(text.replace(/```/g, "'''"));
    lines.push('```');
    lines.push('');
  }
  return lines.join('\n').replace(/[ \t\r]+$/gm, '');
}

function outputs() {
  const result = build();
  const { npm, crates, unresolved, rootPkg } = result;
  const thirdParty = npm.filter((p) => p.name !== 'vibeforge');
  const listJson = {
    generatedBy: 'scripts/license-audit.mjs',
    project: { name: 'VibeForge', version: rootPkg.version, license: 'MIT' },
    packages: thirdParty.map((p) => ({ name: p.name, version: p.version, license: p.license, classification: p.classification, repository: p.repository, note: p.note })),
    crates: crates.filter((c) => !c.first_party).map((c) => ({ name: c.name, version: c.version, license: c.license })),
  };
  const textIndex = [];
  const texts = [];
  const byText = new Map();
  for (const p of thirdParty) {
    const t = p.text.trim();
    if (!t) continue;
    if (!byText.has(t)) { byText.set(t, texts.length); texts.push(t); }
    textIndex.push([`${p.name}@${p.version}`, byText.get(t)]);
  }
  const textsJson = { texts, index: Object.fromEntries(textIndex) };
  const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const licenseTs = `// Generated by scripts/license-audit.mjs from /LICENSE. Do not edit; rerun the script.\nexport const PROJECT_LICENSE_TEXT = ${JSON.stringify(license)};\n`;
  const flagged = [...thirdParty.filter((p) => p.classification !== 'permissive'), ...crates.filter((c) => c.classification !== 'permissive')]
    .map((p) => ({ name: p.name, version: p.version, license: p.license, classification: p.classification, note: p.note || null }));
  const audit = {
    generatedBy: 'scripts/license-audit.mjs',
    project: { name: 'VibeForge', version: rootPkg.version, license: 'MIT', copyright: license.match(/^Copyright.*$/m)?.[0] || null },
    counts: {
      npm: thirdParty.length,
      byClassification: thirdParty.reduce((acc, p) => ({ ...acc, [p.classification]: (acc[p.classification] || 0) + 1 }), {}),
      byScope: thirdParty.reduce((acc, p) => { for (const s of p.scopes) acc[s] = (acc[s] || 0) + 1; return acc; }, {}),
      crates: crates.length,
      noLicenseFile: thirdParty.filter((p) => !p.text).length,
    },
    flagged,
    unresolved,
    npm: thirdParty.map(({ text, ...rest }) => ({ ...rest, hasLicenseText: Boolean(text) })),
    crates,
  };
  return {
    'THIRD_PARTY_NOTICES.md': renderNotices(result) + '\n',
    'src/features/about/third-party.generated.json': JSON.stringify(listJson) + '\n',
    'src/features/about/third-party-texts.generated.json': JSON.stringify(textsJson) + '\n',
    'src/features/about/license-text.generated.ts': licenseTs,
    'docs/overview/evidence/acceptance/license-audit/license-audit.json': JSON.stringify(audit, null, 2) + '\n',
    _audit: audit,
  };
}

const out = outputs();
const audit = out._audit;
delete out._audit;
let stale = [];
for (const [file, content] of Object.entries(out)) {
  const full = path.join(root, file);
  if (check) {
    const current = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (current !== content) stale.push(file);
  } else {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}
const unreviewed = audit.flagged.filter((f) => (f.classification === 'strong-copyleft' || f.classification === 'unknown') && !f.note && !f.license.startsWith('UNVERIFIED'));
console.log(`npm packages: ${audit.counts.npm} ${JSON.stringify(audit.counts.byClassification)}; crates: ${audit.counts.crates}; flagged: ${audit.flagged.length}; unresolved: ${audit.unresolved.length}; no license file: ${audit.counts.noLicenseFile}`);
for (const f of audit.flagged) console.log(`  flagged ${f.name}@${f.version}: ${f.license} [${f.classification}]${f.note ? ' (reviewed)' : ''}`);
if (check) {
  if (stale.length) console.error(`Stale generated files: ${stale.join(', ')}. Run: node scripts/license-audit.mjs`);
  if (unreviewed.length) console.error(`Unreviewed strong-copyleft/unknown licenses: ${unreviewed.map((f) => f.name).join(', ')}`);
  process.exit(stale.length || unreviewed.length ? 1 : 0);
} else {
  for (const file of Object.keys(out)) console.log(`wrote ${rel(path.join(root, file))}`);
}
