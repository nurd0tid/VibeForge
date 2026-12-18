'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BatteryFull, Camera, Check, ChevronDown, Keyboard, Laptop, Maximize2, Minimize2, Minus, Monitor, Plus, RotateCcw, Search, Signal, Smartphone, Tablet, TabletSmartphone, Wifi } from 'lucide-react';
import { breakpointsOf, resolveColor, screenSizeAt, screenSizeLabels, screenSizes, widgetDef, type BuilderDocument, type Page, type ScreenSize } from '@/lib/flutter-builder/model';
import {
  customDevice, customLimits, defaultDeviceId, deviceCategoryLabels, deviceForScreenSize, deviceFromPreset, fitScale, nextZoom, physicalSize, presetById, searchDevices, viewport,
  type CanvasDevice, type DeviceCategory, type DevicePreset,
} from '@/lib/flutter-builder/devices';
import { captureRegion } from './client';
import { WidgetIcon } from './widget-icons';

const storageKey = 'vibeforge.builder.canvasDevice';
const sizeIcons: Record<ScreenSize, typeof Smartphone> = { mobile: Smartphone, tablet: Tablet, tabletLandscape: TabletSmartphone, desktop: Monitor };
const categoryOrder: DeviceCategory[] = ['iphone', 'android', 'tablet', 'foldable', 'desktop'];
const bezel = 12;

function loadDevice(): CanvasDevice {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as CanvasDevice | null;
    if (saved && Number.isInteger(saved.width) && Number.isInteger(saved.height) && (saved.presetId === null || presetById(saved.presetId))) return saved;
  } catch { /* fall back to the default */ }
  return deviceFromPreset(presetById(defaultDeviceId)!);
}

/** Relative luminance of a #RRGGBB color, to pick status bar icon color. */
function isDark(hex: string | null | undefined) {
  if (!hex || !/^#[0-9a-f]{6}/i.test(hex)) return false;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
}

function DeviceSelector({ device, onChange }: { device: CanvasDevice; onChange: (device: CanvasDevice) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [width, setWidth] = useState(String(device.width));
  const [height, setHeight] = useState(String(device.height));
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const preset = device.presetId ? presetById(device.presetId) : undefined;
  const results = useMemo(() => searchDevices(query), [query]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', escape); };
  }, [open]);
  const choose = (next: DevicePreset) => { onChange(deviceFromPreset(next, device.landscape)); setOpen(false); };
  const apply = () => {
    const next = customDevice(Number(width), Number(height));
    if (typeof next === 'string') { setProblem(next); return; }
    setProblem('');
    onChange(next);
    setOpen(false);
  };
  return (
    <div ref={box} className="relative min-w-0 max-w-full">
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label="Canvas device preset" title="Choose the canvas device"
        onClick={() => { setOpen(!open); setWidth(String(device.width)); setHeight(String(device.height)); setQuery(''); setProblem(''); }}
        className="flex h-8 max-w-full items-center gap-2 rounded-l-md px-3 text-[13px] font-medium text-foreground hover:bg-muted aria-expanded:bg-muted">
        {preset?.category === 'desktop' ? <Laptop className="size-4" /> : preset?.category === 'tablet' ? <Tablet className="size-4" /> : <Smartphone className="size-4" />}
        <span className="min-w-0 max-w-44 truncate">{preset ? preset.name : `Custom ${device.width} × ${device.height}`}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </button>
      {open && (
        <div role="dialog" aria-label="Device presets" className="absolute left-1/2 top-10 z-40 flex w-[22rem] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-2xl">
          <div className="p-2">
            <label className="flex h-8 items-center gap-2 rounded-md border border-primary/70 bg-background px-2 text-sm focus-within:ring-2 focus-within:ring-primary/40">
              <Search className="size-3.5 text-muted-foreground" />
              <input autoFocus aria-label="Search devices" placeholder="Search devices…" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent outline-none" />
            </label>
          </div>
          <div role="listbox" aria-label="Devices" className="max-h-[min(26rem,55vh)] overflow-y-auto pb-1">
            {categoryOrder.map((category) => {
              const entries = results.filter((entry) => entry.category === category);
              if (!entries.length) return null;
              return (
                <div key={category} role="group" aria-label={deviceCategoryLabels[category]}>
                  <p className="px-3 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">{deviceCategoryLabels[category]}</p>
                  {entries.map((entry) => {
                    const physical = physicalSize(entry);
                    const selected = entry.id === device.presetId;
                    return (
                      <button key={entry.id} type="button" role="option" aria-selected={selected} onClick={() => choose(entry)}
                        title={`${entry.width} × ${entry.height} logical at ${entry.pixelRatio}x · source: ${entry.source}`}
                        className={`flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-muted ${selected ? 'bg-muted/70' : ''}`}>
                        {entry.category === 'desktop' ? <Laptop className="size-4 shrink-0 text-muted-foreground" /> : entry.category === 'foldable' ? <TabletSmartphone className="size-4 shrink-0 text-muted-foreground" /> : entry.category === 'tablet' ? <Tablet className="size-4 shrink-0 text-muted-foreground" /> : <Smartphone className="size-4 shrink-0 text-muted-foreground" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px]">{entry.name}</span>
                          <span className="block text-[11px] text-muted-foreground">
                            {entry.year ? `${entry.year} · ` : ''}{physical.width} × {physical.height}
                            <span className="ml-1.5 opacity-70">{entry.width} × {entry.height} @{entry.pixelRatio}x</span>
                          </span>
                        </span>
                        {selected && <Check aria-hidden className="size-4 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {!results.length && <p className="px-3 py-4 text-center text-xs text-muted-foreground">No device matches “{query}”.</p>}
          </div>
          <form noValidate className="flex items-center gap-2 border-t border-border p-2" onSubmit={(event) => { event.preventDefault(); apply(); }}>
            <span className="text-[11px] leading-tight text-muted-foreground">Custom<br />size (px)</span>
            <input aria-label="Custom width" type="number" min={customLimits.min} max={customLimits.max} value={width} onChange={(event) => setWidth(event.target.value)} className="h-8 w-16 rounded-md border border-border bg-background px-2 text-center text-sm tabular-nums" />
            <span className="text-xs text-muted-foreground">×</span>
            <input aria-label="Custom height" type="number" min={customLimits.min} max={customLimits.max} value={height} onChange={(event) => setHeight(event.target.value)} className="h-8 w-16 rounded-md border border-border bg-background px-2 text-center text-sm tabular-nums" />
            <button type="submit" className="ml-auto h-8 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">Apply</button>
          </form>
          {problem && <p role="alert" className="px-3 pb-2 text-xs text-destructive">{problem}</p>}
        </div>
      )}
    </div>
  );
}

function StatusBar({ preset, dark, height }: { preset?: DevicePreset; dark: boolean; height: number }) {
  if (!preset || height <= 0) return null;
  const color = dark ? '#ffffff' : '#000000';
  return (
    <div aria-hidden data-status-bar className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between font-sans"
      style={{ height, color, padding: preset.platform === 'ios' ? '0 30px 0 34px' : '0 18px', fontSize: preset.platform === 'ios' ? 16 : 13, fontWeight: 600 }}>
      <span style={{ paddingTop: preset.cutout === 'island' ? 4 : 0 }}>9:41</span>
      {preset.cutout === 'island' && <span className="absolute left-1/2 top-[11px] h-[35px] w-[124px] -translate-x-1/2 rounded-full bg-black" />}
      {preset.cutout === 'notch' && <span className="absolute left-1/2 top-0 h-[32px] w-[160px] -translate-x-1/2 rounded-b-[20px] bg-black" />}
      {preset.cutout === 'punch' && <span className="absolute left-1/2 top-[8px] size-[12px] -translate-x-1/2 rounded-full bg-black" />}
      <span className="flex items-center gap-1" style={{ paddingTop: preset.cutout === 'island' ? 4 : 0 }}>
        <Signal className="size-4" strokeWidth={2.5} /><Wifi className="size-4" strokeWidth={2.5} /><BatteryFull className="size-5" strokeWidth={2} />
      </span>
    </div>
  );
}

/** An on-screen keyboard preview: shows the space the system keyboard takes; the page resizes as Scaffold does. */
function KeyboardPreview({ height, ios }: { height: number; ios: boolean }) {
  const rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  return (
    <div data-keyboard-preview aria-label="Keyboard preview" className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2.5 px-1 pt-2 font-sans"
      style={{ height, background: ios ? '#d1d3d9' : '#e8eaed' }}>
      {rows.map((row, index) => (
        <div key={row} className="flex justify-center gap-1.5" style={{ paddingInline: index === 1 ? 18 : index === 2 ? 46 : 0 }}>
          {[...row].map((key) => <span key={key} className="grid h-10 flex-1 place-items-center rounded-[5px] bg-white text-lg text-black shadow-[0_1px_0_#898a8d]">{key}</span>)}
        </div>
      ))}
      <div className="flex gap-1.5 px-1">
        <span className="h-10 w-20 rounded-[5px] bg-[#abafba]" />
        <span className="grid h-10 flex-1 place-items-center rounded-[5px] bg-white text-sm text-black">space</span>
        <span className="h-10 w-20 rounded-[5px] bg-[#abafba]" />
      </div>
    </div>
  );
}

type Props = {
  document: BuilderDocument; page: Page; selected?: string; fullscreen: boolean; onFullscreen: (value: boolean) => void;
  children: (canvas: { viewport: { width: number; height: number }; insets: { top: number; bottom: number }; keyboard: number }) => ReactNode;
};

/** The central canvas: device presets, orientation, zoom and fit, frame, keyboard and screenshots around the page preview. */
export function DeviceCanvas({ document, page, selected, fullscreen, onFullscreen, children }: Props) {
  const [device, setDeviceState] = useState<CanvasDevice>(() => (typeof window === 'undefined' ? deviceFromPreset(presetById(defaultDeviceId)!) : loadDevice()));
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [frame, setFrame] = useState(true);
  const [keyboard, setKeyboard] = useState(false);
  const [shot, setShot] = useState<{ open: boolean; message?: string }>({ open: false });
  const [area, setArea] = useState({ width: 900, height: 800 });
  const scroller = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const setDevice = useCallback((next: CanvasDevice) => {
    setDeviceState(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage is optional */ }
  }, []);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setArea({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const preset = device.presetId ? presetById(device.presetId) : undefined;
  const size = viewport(device);
  const component = Boolean(page.component);
  const showFrame = frame && !component;
  // Landscape phones keep no top inset for the status bar in this preview; tablets and desktops keep theirs.
  const insets = !preset || component ? { top: 0, bottom: 0 } : device.landscape ? { top: preset.category === 'tablet' ? preset.insets.top : 0, bottom: preset.insets.bottom ? 21 : 0 } : preset.insets;
  const keyboardHeight = keyboard && !component ? Math.round(Math.min(size.height * (device.landscape ? 0.55 : 0.4), 336)) : 0;
  const outer = { width: size.width + (showFrame ? bezel * 2 : 0), height: size.height + (showFrame ? bezel * 2 : 0) };
  // Fit leaves room for the floating zoom/device bar above and the canvas toolbar below (the scroller's padding).
  const scale = zoom === 'fit' ? fitScale(size, { width: area.width - 48, height: area.height - 144 }, showFrame ? bezel : 0, 16) : zoom;
  const breakpoints = breakpointsOf(document);
  const current = screenSizeAt(breakpoints, size.width);
  const bands: Record<ScreenSize, [number, number]> = { mobile: [1, breakpoints.small - 1], tablet: [breakpoints.small, breakpoints.medium - 1], tabletLandscape: [breakpoints.medium, breakpoints.large - 1], desktop: [breakpoints.large, Infinity] };
  const root = document.widgets[page.rootId]?.props ?? {};
  const topColor = resolveColor(document.theme, (root.showAppBar === true ? (root.appBarColor as string | null) : (root.backgroundColor as string | null)) ?? '#fef7ff');

  // The selection label sits above the selected widget, outside the scaled page so it stays readable.
  const [label, setLabel] = useState<{ x: number; y: number; text: string; type: string }>();
  useLayoutEffect(() => {
    const host = scroller.current;
    const measure = () => {
      const target = selected && selected !== page.rootId ? host?.querySelector<HTMLElement>(`[data-widget-id="${CSS.escape(selected)}"]`) : null;
      if (!host || !target) { setLabel(undefined); return; }
      const box = target.getBoundingClientRect();
      const base = host.getBoundingClientRect();
      // A widget scrolled out of the device has no outline to label.
      const visible = screen.current?.getBoundingClientRect();
      if (visible && (box.top >= visible.bottom || box.bottom <= visible.top)) { setLabel(undefined); return; }
      const widget = document.widgets[selected!];
      setLabel({ x: box.left - base.left + host.scrollLeft, y: box.top - base.top + host.scrollTop, text: widget?.name ?? widgetDef(widget?.type ?? '')?.label ?? '', type: widget?.type ?? '' });
    };
    measure();
    const frameId = requestAnimationFrame(measure);
    // The page scrolls inside the device; scroll events do not bubble, so they are captured.
    host?.addEventListener('scroll', measure, true);
    return () => { cancelAnimationFrame(frameId); host?.removeEventListener('scroll', measure, true); };
  }, [selected, document, page.rootId, scale, size.width, size.height, area.width, area.height, keyboardHeight, showFrame]);

  const onWheel = (event: React.WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setZoom(nextZoom(scale, event.deltaY < 0 ? 1 : -1));
  };
  const capture = async (mode: 'save' | 'copy') => {
    if (!screen.current) return;
    setShot({ open: false });
    // Hide the selection outline label while capturing, then restore it.
    const result = await captureRegion(screen.current, mode, `${page.name} ${preset?.name ?? `${size.width}x${size.height}`}`);
    setShot({ open: false, message: result.error ?? (result.copied ? `Copied a ${result.width} × ${result.height} screenshot.` : result.path ? `Saved ${result.path}` : undefined) });
  };
  useEffect(() => {
    if (!shot.message) return;
    const timer = setTimeout(() => setShot({ open: false }), 4000);
    return () => clearTimeout(timer);
  }, [shot.message]);
  useEffect(() => {
    if (!fullscreen) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onFullscreen(false); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [fullscreen, onFullscreen]);

  const toolButton = 'grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 aria-pressed:bg-primary/15 aria-pressed:text-primary';
  return (
    <section aria-label="Canvas" className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#e8e9ed] dark:bg-[#14151a]">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-wrap items-start justify-between gap-2 p-2.5">
        <div role="group" aria-label="Zoom" className="pointer-events-auto flex min-w-0 max-w-full flex-wrap items-center rounded-lg border border-border bg-card/95 shadow-sm backdrop-blur">
          <button type="button" className={toolButton} aria-label="Zoom out" title="Zoom out (⌘ scroll)" onClick={() => setZoom(nextZoom(scale, -1))}><Minus className="size-4" /></button>
          <button type="button" className="h-8 min-w-14 px-1 text-[13px] font-medium tabular-nums text-foreground hover:bg-muted" aria-label="Zoom level, choose to fit" title="Fit to the canvas" onClick={() => setZoom('fit')}>
            {zoom === 'fit' ? 'Fit' : `${Math.round(scale * 100)}%`}
          </button>
          <button type="button" className={toolButton} aria-label="Zoom in" title="Zoom in (⌘ scroll)" onClick={() => setZoom(nextZoom(scale, 1))}><Plus className="size-4" /></button>
          <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
          <button type="button" className={toolButton} aria-pressed={fullscreen} aria-label={fullscreen ? 'Exit full screen canvas' : 'Full screen canvas'} title={fullscreen ? 'Exit full screen (Esc)' : 'Full screen canvas'} onClick={() => onFullscreen(!fullscreen)}>
            {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </button>
        </div>
        {!component && (
          <div className="pointer-events-auto flex min-w-0 max-w-full flex-wrap items-center rounded-lg border border-border bg-card/95 shadow-sm backdrop-blur">
            <DeviceSelector device={device} onChange={setDevice} />
            <span className="h-5 w-px bg-border" aria-hidden />
            <button type="button" className={toolButton} aria-pressed={device.landscape} aria-label="Landscape orientation" title={device.landscape ? 'Portrait' : 'Landscape'}
              onClick={() => setDevice({ ...device, landscape: !device.landscape })}><RotateCcw className="size-4" /></button>
          </div>
        )}
        <span className="w-24" aria-hidden />
      </div>

      <div ref={scroller} onWheel={onWheel} data-canvas-scroller className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full min-w-full place-items-center px-6 pb-20 pt-16" style={{ width: 'max-content', height: 'max-content' }}>
          <div style={{ width: outer.width * scale, height: outer.height * scale }}>
            <div data-canvas-scale={scale} style={{ width: outer.width, height: outer.height, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
              {component ? (
                <div ref={screen}>{children({ viewport: { width: Math.min(size.width, 600), height: size.height }, insets, keyboard: 0 })}</div>
              ) : (
                <div className={showFrame ? 'relative shadow-[inset_0_0_0_2px_#2c2d33,0_20px_60px_rgba(0,0,0,.3)] dark:shadow-[inset_0_0_0_2px_#2c2d33,0_20px_60px_rgba(0,0,0,.55)]' : 'relative'}
                  style={showFrame ? { padding: bezel, background: '#0b0b0d', borderRadius: (preset?.radius ?? 12) + bezel } : undefined}>
                  <div ref={screen} data-device-screen={preset?.id ?? 'custom'} className="relative overflow-hidden" style={{ borderRadius: showFrame ? preset?.radius ?? 4 : 0, isolation: 'isolate' }}>
                    {children({ viewport: size, insets, keyboard: keyboardHeight })}
                    {showFrame && <StatusBar preset={preset} dark={isDark(topColor)} height={insets.top} />}
                    {keyboardHeight > 0 && <KeyboardPreview height={keyboardHeight} ios={preset?.platform === 'ios'} />}
                    {showFrame && preset?.platform === 'ios' && insets.bottom > 0 && !keyboardHeight && (
                      <span aria-hidden className="pointer-events-none absolute bottom-2 left-1/2 z-20 h-[5px] w-[134px] -translate-x-1/2 rounded-full bg-black/85" />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        {label && (
          <span aria-hidden data-selection-label className="pointer-events-none absolute z-20 flex -translate-y-full items-center gap-1 whitespace-nowrap rounded-t-[4px] bg-[#6f86e6] px-1.5 py-0.5 text-[11px] font-medium text-white"
            style={{ left: label.x, top: label.y }}>
            <WidgetIcon type={label.type} className="size-3" />{label.text}
          </span>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-2">
        <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-xl border border-border bg-card/95 p-1 shadow-lg backdrop-blur">
          <div role="group" aria-label="Canvas device" className="flex flex-wrap items-center justify-center gap-0.5">
            {screenSizes.map((entry) => {
              const Icon = sizeIcons[entry];
              return (
                <button key={entry} type="button" aria-pressed={current === entry} title={`${screenSizeLabels[entry]} breakpoint`} className={toolButton}
                  onClick={() => setDevice(deviceForScreenSize(entry, bands[entry]))}>
                  <Icon className="size-4" /><span className="sr-only">{screenSizeLabels[entry]}</span>
                </button>
              );
            })}
          </div>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <button type="button" className={toolButton} aria-pressed={frame} aria-label="Show device frame" title="Device frame" disabled={component} onClick={() => setFrame(!frame)}><TabletSmartphone className="size-4" /></button>
          <button type="button" className={toolButton} aria-pressed={keyboard} aria-label="Show keyboard" title="Keyboard preview" disabled={component} onClick={() => setKeyboard(!keyboard)}><Keyboard className="size-4" /></button>
          <div className="relative">
            <button type="button" className={toolButton} aria-expanded={shot.open} aria-label="Screenshot" title="Screenshot of the canvas" onClick={() => setShot({ open: !shot.open })}><Camera className="size-4" /></button>
            {shot.open && (
              <div role="menu" aria-label="Screenshot" className="absolute bottom-10 left-1/2 w-44 -translate-x-1/2 rounded-md border border-border bg-popover p-1 text-sm shadow-xl">
                <button type="button" role="menuitem" className="w-full rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => void capture('save')}>Save as PNG…</button>
                <button type="button" role="menuitem" className="w-full rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => void capture('copy')}>Copy to clipboard</button>
              </div>
            )}
          </div>
          <span className="whitespace-nowrap px-2 text-[11px] tabular-nums text-muted-foreground" aria-live="polite" data-viewport>{size.width} × {size.height}</span>
        </div>
      </div>
      {shot.message && <p role="status" className="absolute bottom-16 left-1/2 z-30 -translate-x-1/2 rounded-md bg-popover px-3 py-1.5 text-xs shadow-lg">{shot.message}</p>}
    </section>
  );
}

