import assert from 'node:assert/strict';
import test from 'node:test';
import { describeLoadError } from './browser-load-error.ts';

test('XWB-0010: a failed page names the host and says whether the network or a local server is the cause', () => {
  assert.equal(describeLoadError(-3, 'https://example.com/'), null);
  assert.equal(describeLoadError(-106, 'https://example.com/')?.title, 'You are offline');
  assert.equal(describeLoadError(-105, 'https://example.com/', false)?.title, 'You are offline');
  assert.match(describeLoadError(-130, 'https://example.com/')!.title, /example\.com could not be reached/);
  assert.match(describeLoadError(-20, 'https://example.com/')!.title, /blocked/);
  assert.match(describeLoadError(-202, 'https://example.com/')!.title, /not trusted/);
  // A stopped local server is never blamed on the internet connection.
  assert.match(describeLoadError(-102, 'http://localhost:3000/', false)!.title, /Nothing is running at localhost:3000/);
  assert.match(describeLoadError(-102, 'http://example.com/')!.title, /did not load/);
});
