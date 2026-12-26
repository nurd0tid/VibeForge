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

test('failed local files name the path instead of showing an empty host', () => {
  const file = 'file:///C:/Users/me/Downloads/Foodieland%20Web/index.html';
  assert.match(describeLoadError(-6, file)!.title, /Local file not found/);
  assert.match(describeLoadError(-6, file)!.detail, /C:\\Users\\me\\Downloads\\Foodieland Web\\index.html/);
  assert.match(describeLoadError(-10, file)!.title, /access was blocked/);
});
