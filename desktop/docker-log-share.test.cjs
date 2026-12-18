// XWB-0004: redaction and size cap of container log excerpts (pure), plus the excerpt over the FAKE Docker engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const { redactLogText, secretValues, excerpt, maxBytes } = require('./docker-log-share.cjs');

test('redacts exact secret env values, URLs, headers, tokens, keys and secret fields; leaves ordinary text', () => {
  const secrets = secretValues(['API_TOKEN=tok-value-123', 'DATABASE_URL=postgres://app:db-pass-99@db/app', 'PATH=/usr/bin', 'SHORT_KEY=abc']);
  assert.deepEqual(secrets.map((entry) => entry.name), ['API_TOKEN', 'DATABASE_URL', 'SHORT_KEY']);
  const input = [
    '\u001b[31mERROR\u001b[0m token tok-value-123 rejected',
    'db postgres://app:db-pass-99@db/app up',
    'Authorization: Bearer abc.def.ghi-123456',
    'curl -H "authorization: Basic dXNlcjpwYXNz"',
    'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    'aws AKIAIOSFODNN7EXAMPLE gh ghp_0123456789abcdefghijABCDEFGHIJ0123456789 slack xoxb-1234567890-abcdef',
    'openai sk-proj-abcdefghijklmnopqrstuvwxyz012345',
    'login user=alice password=hunter2 ok {"apiKey": "k-123", "name": "bob"} client_secret=xyz&scope=read',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----',
    'GET /health 200 2ms user=alice',
  ].join('\n');
  const { text, counts } = redactLogText(input, secrets);
  for (const leak of ['tok-value-123', 'db-pass-99', 'abc.def.ghi-123456', 'dXNlcjpwYXNz', 'SflKxwRJ', 'AKIAIOSFODNN7EXAMPLE', 'ghp_0123', 'xoxb-1234', 'sk-proj-abc', 'hunter2', 'k-123', 'xyz', 'MIIEow']) {
    assert.ok(!text.includes(leak), `${leak} leaked:\n${text}`);
  }
  assert.ok(!text.includes('\u001b['), 'terminal colour codes are removed');
  assert.match(text, /GET \/health 200 2ms user=alice/);
  assert.match(text, /"name": "bob"/);
  assert.match(text, /token \[redacted API_TOKEN\] rejected/);
  assert.equal(counts['value of API_TOKEN'], 1);
  assert.ok(counts['authorization header'] >= 2 && counts['private key'] === 1 && counts.JWT === 1);
});

test('the excerpt keeps matching lines and the newest lines within the size cap', () => {
  const lines = Array.from({ length: 5000 }, (_, index) => `${String(index).padStart(5, '0')} ${index % 10 === 0 ? 'ERROR' : 'info'} ${'x'.repeat(40)}`);
  const all = excerpt(lines);
  assert.ok(all.truncated);
  assert.ok(Buffer.byteLength(all.lines.join('\n')) <= maxBytes);
  assert.equal(all.lines.at(-1), lines.at(-1), 'the newest line is kept');
  const errors = excerpt(lines, { filter: 'error' });
  assert.equal(errors.matched, 500);
  assert.ok(errors.lines.every((line) => line.includes('ERROR')));
  assert.equal(errors.truncated, false);
});
