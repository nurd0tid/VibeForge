// Apply ledger patches from a JSON file: { revision, rows: { id: {fields} }, add: [row] }. Prints new status counts.
import fs from 'node:fs';
const file = 'docs/overview/FEATURE_PARITY_LEDGER.json';
const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
const patch = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const [id, fields] of Object.entries(patch.rows ?? {})) {
  const row = ledger.rows.find((entry) => entry.id === id);
  if (!row) throw new Error(`no row ${id}`);
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value) && Array.isArray(row[key])) row[key] = [...new Set([...row[key], ...value])];
    else if (key === 'platformEvidence') row[key] = { ...row[key], ...value };
    else row[key] = value;
  }
}
for (const row of patch.add ?? []) {
  if (ledger.rows.some((entry) => entry.id === row.id)) throw new Error(`duplicate ${row.id}`);
  ledger.rows.push({ prerequisites: [], dependencies: [], implementation: [], tests: [], platformEvidence: {}, performanceEvidence: null, blocker: null, approvedException: null, ...row });
}
for (const [id, fields] of Object.entries(patch.tracks ?? {})) Object.assign(ledger.completionTracks.tracks.find((track) => track.id === id), fields);
if (patch.revision) ledger.inventoryRevision = patch.revision;
fs.writeFileSync(file, `${JSON.stringify(ledger, null, 2)}\n`);
const counts = {};
for (const row of ledger.rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
console.log(ledger.inventoryRevision, ledger.rows.length, JSON.stringify(counts));
