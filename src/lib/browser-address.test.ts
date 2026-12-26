import test from 'node:test';
import assert from 'node:assert/strict';
import { browserAddress } from './browser-address.ts';

test('workspace browser: Windows and POSIX HTML paths become file URLs', () => {
  assert.equal(browserAddress('C:\\Users\\mnur2\\Downloads\\Foodieland Web\\index.html'), 'file:///C:/Users/mnur2/Downloads/Foodieland%20Web/index.html');
  assert.equal(browserAddress('/Users/dev/Sites/Foodie Land/index.html'), 'file:///Users/dev/Sites/Foodie%20Land/index.html');
});
test('workspace browser: relative HTML paths resolve under the active project', () => {
  assert.equal(browserAddress('index.html', 'C:\\Users\\mnur2\\Downloads\\Foodieland Web'), 'file:///C:/Users/mnur2/Downloads/Foodieland%20Web/index.html');
  assert.equal(browserAddress('./pages/home.html', 'C:\\Sites\\food'), 'file:///C:/Sites/food/pages/home.html');
  assert.equal(browserAddress('../outside.html', 'C:\\Sites\\food'), 'file:///C:/Sites/outside.html');
});

test('workspace browser: web addresses keep HTTP(S) behavior', () => {
  assert.equal(browserAddress('localhost:3000'), 'http://localhost:3000');
  assert.equal(browserAddress('example.com'), 'https://example.com');
  assert.equal(browserAddress('https://example.com/a'), 'https://example.com/a');
});

test('workspace browser: pasted file URLs stay direct file URLs', () => {
  const file = 'file:///C:/Users/mnur2/Downloads/Foodieland%20Web/index.html';
  assert.equal(browserAddress(file), file);
  assert.equal(browserAddress('C:\\Users\\mnur2\\Downloads\\notes.pdf'), 'file:///C:/Users/mnur2/Downloads/notes.pdf');
});\n