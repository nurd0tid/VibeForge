import assert from 'node:assert/strict';
import test from 'node:test';
import { customDevice, deviceForScreenSize, devicePresets, fitScale, nextZoom, physicalSize, presetById, searchDevices, viewport } from './flutter-builder/devices.ts';

test('device presets have unique ids and physical size equal to logical size times pixel ratio', () => {
  assert.equal(new Set(devicePresets.map((preset) => preset.id)).size, devicePresets.length);
  assert.deepEqual(physicalSize(presetById('iphone-16-pro')!), { width: 1206, height: 2622 });
  assert.deepEqual(physicalSize(presetById('iphone-se-3')!), { width: 750, height: 1334 });
  assert.deepEqual(physicalSize(presetById('pixel-7')!), { width: 1082, height: 2402 });
  for (const preset of devicePresets) {
    assert.ok(preset.width > 0 && preset.height >= preset.width * 0.5, preset.id);
    assert.ok(['apple-hig', 'chrome-devtools', 'manufacturer', 'generic'].includes(preset.source));
    if (preset.category !== 'desktop') assert.ok(preset.year, `${preset.id} names a release year`);
  }
});

test('device search matches name, category and year, and custom sizes are validated', () => {
  assert.ok(searchDevices('pixel').every((preset) => preset.name.includes('Pixel')));
  assert.ok(searchDevices('foldable').length >= 2);
  assert.ok(searchDevices('2022').some((preset) => preset.id === 'iphone-14-pro'));
  assert.equal(searchDevices('').length, devicePresets.length);
  assert.deepEqual(customDevice(393, 852), { presetId: null, width: 393, height: 852, landscape: false });
  assert.match(String(customDevice(100, 852)), /Width must be a whole number/);
  assert.match(String(customDevice(393, 85.2)), /Height must be a whole number/);
});

test('orientation swaps the viewport and screen-size buttons stay inside the theme bands', () => {
  assert.deepEqual(viewport({ presetId: 'x', width: 393, height: 852, landscape: true }), { width: 852, height: 393 });
  const bands = { mobile: [1, 599], tablet: [600, 899], tabletLandscape: [900, 1199], desktop: [1200, Infinity] } as const;
  for (const [size, band] of Object.entries(bands)) {
    const width = viewport(deviceForScreenSize(size as keyof typeof bands, [...band] as [number, number])).width;
    assert.ok(width >= band[0] && width <= band[1], `${size} ${width}`);
  }
  assert.equal(viewport(deviceForScreenSize('desktop', [1200, Infinity])).width, 1280);
  // A custom large breakpoint of 1000 makes 1280 desktop still valid, and narrows Tablet landscape.
  const narrow = viewport(deviceForScreenSize('tabletLandscape', [900, 999])).width;
  assert.ok(narrow >= 900 && narrow <= 999, String(narrow));
});

test('fit and zoom steps', () => {
  assert.equal(fitScale({ width: 393, height: 852 }, { width: 2000, height: 2000 }), 1);
  assert.ok(fitScale({ width: 393, height: 852 }, { width: 800, height: 600 }) < 0.7);
  assert.equal(nextZoom(1, 1), 1.25);
  assert.equal(nextZoom(1, -1), 0.9);
  assert.equal(nextZoom(0.62, 1), 0.67);
  assert.equal(nextZoom(0.25, -1), 0.25);
});
