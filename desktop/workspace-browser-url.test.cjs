'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { workspaceGuestUrl } = require('./workspace-browser-url.cjs');

const appUrl = 'http://127.0.0.1:3456/';

test('Workspace browser accepts web pages and arbitrary local file URLs', () => {
  assert.equal(workspaceGuestUrl('https://example.com/', appUrl), true);
  assert.equal(workspaceGuestUrl('about:blank', appUrl), true);
  assert.equal(workspaceGuestUrl('file:///C:/Users/me/Documents/report.pdf', appUrl), true);
  assert.equal(workspaceGuestUrl('file:///C:/Users/me/Downloads/Foodieland%20Web/index.html', appUrl), true);
});

test('Workspace browser refuses the privileged app origin and unsupported schemes', () => {
  assert.equal(workspaceGuestUrl(appUrl, appUrl), false);
  assert.equal(workspaceGuestUrl('ftp://example.com/file', appUrl), false);
  assert.equal(workspaceGuestUrl('file://user:password@server/share/a.html', appUrl), false);
  assert.equal(workspaceGuestUrl('not a URL', appUrl), false);
});
