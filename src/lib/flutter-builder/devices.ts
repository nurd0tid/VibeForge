/**
 * Visual device presets for the Builder canvas. A preset only sizes the canvas: it is not a runtime target.
 * Running the app uses the devices the Flutter toolchain detects (Devices & SDK).
 *
 * Every preset records where its numbers come from:
 * - `apple-hig`: logical points and scale from Apple's Human Interface Guidelines device size table; physical = logical × scale.
 * - `chrome-devtools`: the viewport and device pixel ratio of Chromium DevTools' emulated device list.
 * - `manufacturer`: the panel resolution published by the manufacturer, divided by the stated default display density.
 * - `generic`: a common desktop or web window size, not a specific device.
 * Safe-area insets are portrait preview values for the status bar and home indicator; the running app reads the real ones.
 */
import type { ScreenSize } from './model.ts';

export type DeviceCategory = 'iphone' | 'android' | 'tablet' | 'foldable' | 'desktop';
export type Cutout = 'island' | 'notch' | 'punch' | 'none';
export type DevicePreset = {
  id: string;
  name: string;
  category: DeviceCategory;
  /** Release year, when the preset is a real device. */
  year?: number;
  /** Portrait logical size in Flutter logical pixels. */
  width: number;
  height: number;
  pixelRatio: number;
  cutout: Cutout;
  /** Portrait top and bottom safe-area insets in logical pixels. */
  insets: { top: number; bottom: number };
  /** Device outline corner radius in logical pixels. */
  radius: number;
  platform: 'ios' | 'android' | 'web';
  source: 'apple-hig' | 'chrome-devtools' | 'manufacturer' | 'generic';
};

export const deviceCategoryLabels: Record<DeviceCategory, string> = {
  iphone: 'iPhone', android: 'Android phones', tablet: 'Tablets', foldable: 'Foldables', desktop: 'Desktop and web',
};

const island = { cutout: 'island', insets: { top: 59, bottom: 34 }, radius: 55, platform: 'ios', source: 'apple-hig' } as const;
const android = { cutout: 'punch', insets: { top: 24, bottom: 0 }, radius: 36, platform: 'android' } as const;
const ipad = { category: 'tablet', cutout: 'none', insets: { top: 24, bottom: 20 }, radius: 18, platform: 'ios', source: 'apple-hig', pixelRatio: 2 } as const;

export const devicePresets: readonly DevicePreset[] = [
  { id: 'iphone-16-pro-max', name: 'iPhone 16 Pro Max', category: 'iphone', year: 2024, width: 440, height: 956, pixelRatio: 3, ...island, insets: { top: 62, bottom: 34 } },
  { id: 'iphone-16-pro', name: 'iPhone 16 Pro', category: 'iphone', year: 2024, width: 402, height: 874, pixelRatio: 3, ...island, insets: { top: 62, bottom: 34 } },
  { id: 'iphone-16-plus', name: 'iPhone 16 Plus', category: 'iphone', year: 2024, width: 430, height: 932, pixelRatio: 3, ...island },
  { id: 'iphone-16', name: 'iPhone 16', category: 'iphone', year: 2024, width: 393, height: 852, pixelRatio: 3, ...island },
  { id: 'iphone-15-pro-max', name: 'iPhone 15 Pro Max', category: 'iphone', year: 2023, width: 430, height: 932, pixelRatio: 3, ...island },
  { id: 'iphone-15-pro', name: 'iPhone 15 Pro', category: 'iphone', year: 2023, width: 393, height: 852, pixelRatio: 3, ...island },
  { id: 'iphone-14-pro-max', name: 'iPhone 14 Pro Max', category: 'iphone', year: 2022, width: 430, height: 932, pixelRatio: 3, ...island },
  { id: 'iphone-14-pro', name: 'iPhone 14 Pro', category: 'iphone', year: 2022, width: 393, height: 852, pixelRatio: 3, ...island },
  { id: 'iphone-se-3', name: 'iPhone SE (3rd gen)', category: 'iphone', year: 2022, width: 375, height: 667, pixelRatio: 2, cutout: 'none', insets: { top: 20, bottom: 0 }, radius: 0, platform: 'ios', source: 'apple-hig' },
  { id: 'iphone-13', name: 'iPhone 13', category: 'iphone', year: 2021, width: 390, height: 844, pixelRatio: 3, cutout: 'notch', insets: { top: 47, bottom: 34 }, radius: 47, platform: 'ios', source: 'apple-hig' },
  // Pixel 9: 1080 × 2424 panel at the 420 dpi (2.625) default density.
  { id: 'pixel-9', name: 'Pixel 9', category: 'android', year: 2024, width: 411, height: 923, pixelRatio: 2.625, ...android, source: 'manufacturer' },
  { id: 'pixel-7', name: 'Pixel 7', category: 'android', year: 2022, width: 412, height: 915, pixelRatio: 2.625, ...android, source: 'chrome-devtools' },
  { id: 'galaxy-s20-ultra', name: 'Galaxy S20 Ultra', category: 'android', year: 2020, width: 412, height: 915, pixelRatio: 3.5, ...android, source: 'chrome-devtools' },
  { id: 'galaxy-a51', name: 'Galaxy A51/71', category: 'android', year: 2019, width: 412, height: 914, pixelRatio: 2.625, ...android, source: 'chrome-devtools' },
  { id: 'galaxy-s8-plus', name: 'Galaxy S8+', category: 'android', year: 2017, width: 360, height: 740, pixelRatio: 4, cutout: 'none', insets: { top: 24, bottom: 0 }, radius: 30, platform: 'android', source: 'chrome-devtools' },
  { id: 'pixel-3-xl', name: 'Pixel 3 XL', category: 'android', year: 2018, width: 393, height: 786, pixelRatio: 2.75, cutout: 'notch', insets: { top: 24, bottom: 0 }, radius: 30, platform: 'android', source: 'chrome-devtools' },
  { id: 'ipad-pro-13-m4', name: 'iPad Pro 13" (M4)', year: 2024, width: 1032, height: 1376, ...ipad },
  { id: 'ipad-pro-11-m4', name: 'iPad Pro 11" (M4)', year: 2024, width: 834, height: 1210, ...ipad },
  { id: 'ipad-air-11-m2', name: 'iPad Air 11" (M2)', year: 2024, width: 820, height: 1180, ...ipad },
  { id: 'ipad-mini-6', name: 'iPad mini (6th gen)', year: 2021, width: 744, height: 1133, ...ipad },
  { id: 'surface-pro-7', name: 'Surface Pro 7', category: 'tablet', year: 2019, width: 912, height: 1368, pixelRatio: 2, cutout: 'none', insets: { top: 0, bottom: 0 }, radius: 10, platform: 'web', source: 'chrome-devtools' },
  { id: 'galaxy-z-fold-5', name: 'Galaxy Z Fold 5 (cover)', category: 'foldable', year: 2023, width: 344, height: 882, pixelRatio: 2.625, ...android, source: 'chrome-devtools' },
  { id: 'surface-duo', name: 'Surface Duo (one screen)', category: 'foldable', year: 2020, width: 540, height: 720, pixelRatio: 2.5, cutout: 'none', insets: { top: 24, bottom: 0 }, radius: 14, platform: 'android', source: 'chrome-devtools' },
  { id: 'zenbook-fold', name: 'Asus Zenbook Fold', category: 'foldable', year: 2022, width: 853, height: 1280, pixelRatio: 1.5, cutout: 'none', insets: { top: 0, bottom: 0 }, radius: 12, platform: 'web', source: 'chrome-devtools' },
  { id: 'web-1024', name: 'Web 1024 × 768', category: 'desktop', width: 1024, height: 768, pixelRatio: 1, cutout: 'none', insets: { top: 0, bottom: 0 }, radius: 8, platform: 'web', source: 'generic' },
  { id: 'desktop-1280', name: 'Desktop 1280 × 800', category: 'desktop', width: 1280, height: 800, pixelRatio: 1, cutout: 'none', insets: { top: 0, bottom: 0 }, radius: 8, platform: 'web', source: 'generic' },
  { id: 'desktop-1440', name: 'Desktop 1440 × 900', category: 'desktop', width: 1440, height: 900, pixelRatio: 1, cutout: 'none', insets: { top: 0, bottom: 0 }, radius: 8, platform: 'web', source: 'generic' },
  { id: 'desktop-1920', name: 'Desktop 1920 × 1080', category: 'desktop', width: 1920, height: 1080, pixelRatio: 1, cutout: 'none', insets: { top: 0, bottom: 0 }, radius: 8, platform: 'web', source: 'generic' },
];

export const defaultDeviceId = 'iphone-16';
export const presetById = (id: string) => devicePresets.find((preset) => preset.id === id);

/** The canvas device: a preset, or a custom size, in either orientation. */
export type CanvasDevice = { presetId: string | null; width: number; height: number; landscape: boolean };

export const customLimits = { min: 240, max: 3840 } as const;

export function deviceFromPreset(preset: DevicePreset, landscape = false): CanvasDevice {
  return { presetId: preset.id, width: preset.width, height: preset.height, landscape };
}

/** A custom size; out-of-range or non-integer values are refused rather than clamped silently. */
export function customDevice(width: number, height: number): CanvasDevice | string {
  for (const [label, value] of [['Width', width], ['Height', height]] as const) {
    if (!Number.isInteger(value) || value < customLimits.min || value > customLimits.max) return `${label} must be a whole number from ${customLimits.min} to ${customLimits.max}.`;
  }
  return { presetId: null, width, height, landscape: false };
}

/** The logical size the app sees: portrait size, swapped in landscape. */
export function viewport(device: CanvasDevice): { width: number; height: number } {
  return device.landscape ? { width: device.height, height: device.width } : { width: device.width, height: device.height };
}

/** Physical pixels of a preset, as shown in the catalog. */
export function physicalSize(preset: DevicePreset): { width: number; height: number } {
  return { width: Math.round(preset.width * preset.pixelRatio), height: Math.round(preset.height * preset.pixelRatio) };
}

/** Search by name, category, platform or year. */
export function searchDevices(query: string): DevicePreset[] {
  const term = query.trim().toLowerCase();
  if (!term) return [...devicePresets];
  return devicePresets.filter((preset) => `${preset.name} ${deviceCategoryLabels[preset.category]} ${preset.platform} ${preset.year ?? ''} ${preset.width}x${preset.height}`.toLowerCase().includes(term));
}

/** The representative device for a screen-size button: the first preset whose width falls in the band, else a custom width inside it. */
const representative: Record<ScreenSize, string[]> = {
  mobile: ['iphone-16', 'pixel-7', 'iphone-se-3'],
  tablet: ['ipad-mini-6', 'ipad-air-11-m2'],
  tabletLandscape: ['ipad-air-11-m2', 'ipad-pro-11-m4'],
  desktop: ['desktop-1280', 'desktop-1440', 'desktop-1920'],
};
const typicalWidth: Record<ScreenSize, number> = { mobile: 390, tablet: 768, tabletLandscape: 1024, desktop: 1280 };

export function deviceForScreenSize(size: ScreenSize, band: [number, number]): CanvasDevice {
  const fits = (width: number) => width >= band[0] && width <= band[1];
  for (const id of representative[size]) {
    const preset = presetById(id)!;
    if (fits(preset.width)) return deviceFromPreset(preset);
    if (size === 'tabletLandscape' && fits(preset.height)) return deviceFromPreset(preset, true);
  }
  const width = Math.min(Math.max(typicalWidth[size], band[0]), band[1] === Infinity ? Math.max(typicalWidth[size], band[0]) : band[1]);
  return { presetId: null, width, height: size === 'mobile' ? 852 : size === 'desktop' ? 800 : 1024, landscape: false };
}

/** The largest scale that fits the device (plus its bezel) inside the available canvas area, never above 100 %. */
export function fitScale(device: { width: number; height: number }, area: { width: number; height: number }, bezel = 12, margin = 48): number {
  const scale = Math.min((area.width - margin) / (device.width + bezel * 2), (area.height - margin) / (device.height + bezel * 2), 1);
  return Math.max(0.1, Math.floor(scale * 100) / 100);
}

export const zoomSteps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2] as const;
export function nextZoom(current: number, direction: 1 | -1): number {
  if (direction > 0) return zoomSteps.find((step) => step > current + 0.001) ?? zoomSteps.at(-1)!;
  return [...zoomSteps].reverse().find((step) => step < current - 0.001) ?? zoomSteps[0];
}
