'use client';

import { Fragment, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, BarChart3, Bell, BellDot, Calendar, Check, ChevronLeft, ChevronRight, Compass, DollarSign, Heart, Home, ImageIcon, Info, Landmark, LayoutDashboard, LineChart, List, Mail, Menu, MessageCircle, Phone, Plus,
  Search, Settings, ShoppingCart, Star, TrendingDown, TrendingUp, User, Wallet, X, Zap,
} from 'lucide-react';
import { fieldValueAt, isListType, listItems } from '@/lib/flutter-builder/data-types';
import { evaluateCondition, findVariable, type Scalar, type VarRef } from '@/lib/flutter-builder/logic';
import type { Corners } from '@/lib/design-corners';
import { DashedBorder } from './DashedBorder';
import { extraPreview } from './ExtraPreviews';
import { asPage, bodyOf, breakpointsOf, chartValues, componentOf, cornerNames, responsiveValueAt, screenSizeAt, gradientProblem, parentOf, gradientStops, resolveColor, navBarPages, optionList, shadowList, tightWidth, widgetDef, type BuilderDocument, type Page, type PropValue } from '@/lib/flutter-builder/model';
import type { DropHint } from './Panels';

// A fast HTML approximation for editing. It is not Flutter output: layout, fonts and
// theming can differ. The real result is the Flutter Web Preview of the generated app.

const iconMap = {
  home: Home, star: Star, favorite: Heart, settings: Settings, person: User, search: Search, add: Plus, check: Check,
  close: X, arrow_back: ArrowLeft, arrow_forward: ArrowRight, menu: Menu, info: Info, mail: Mail, phone: Phone, shopping_cart: ShoppingCart,
  show_chart: LineChart, bar_chart: BarChart3, account_balance_wallet: Wallet, notifications: Bell, dashboard: LayoutDashboard, list: List, explore: Compass,
  chat: MessageCircle, calendar_today: Calendar, notifications_none: BellDot, arrow_back_ios_new: ChevronLeft, chevron_right: ChevronRight,
  trending_up: TrendingUp, trending_down: TrendingDown, account_balance: Landmark, bolt: Zap, attach_money: DollarSign,
} as const;
const justify: Record<string, CSSProperties['justifyContent']> = {
  start: 'flex-start', center: 'center', end: 'flex-end', spaceBetween: 'space-between', spaceAround: 'space-around', spaceEvenly: 'space-evenly',
};
const align: Record<string, CSSProperties['alignItems']> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', baseline: 'baseline' };
const boxAlign: Record<string, [string, string]> = {
  topLeft: ['flex-start', 'flex-start'], topCenter: ['flex-start', 'center'], topRight: ['flex-start', 'flex-end'],
  centerLeft: ['center', 'flex-start'], center: ['center', 'center'], centerRight: ['center', 'flex-end'],
  bottomLeft: ['flex-end', 'flex-start'], bottomCenter: ['flex-end', 'center'], bottomRight: ['flex-end', 'flex-end'],
};
const stackAlign: Record<string, [string, string]> = {
  topStart: ['start', 'start'], topCenter: ['start', 'center'], topEnd: ['start', 'end'],
  centerStart: ['center', 'start'], center: ['center', 'center'], centerEnd: ['center', 'end'],
  bottomStart: ['end', 'start'], bottomCenter: ['end', 'center'], bottomEnd: ['end', 'end'],
};
/** CSS for a uniform value with optional per-side (or per-corner) overrides, in CSS order. */
const edgesCss = (p: Record<string, PropValue>, name: string, parts: readonly string[]) => parts.map((part) => `${Number(p[`${name}${part}`] ?? p[name])}px`).join(' ');
const sidesCss = (p: Record<string, PropValue>, name: string) => edgesCss(p, name, ['Top', 'Right', 'Bottom', 'Left']);
const cornersCss = (p: Record<string, PropValue>, name: string) => edgesCss(p, name, ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft']);
const tileText = (p: Record<string, PropValue>) => (
  <span style={{ flex: 1, minWidth: 0 }}>
    <span style={{ display: 'block', fontSize: 16 }}>{String(p.title)}</span>
    {p.subtitle !== '' && <span style={{ display: 'block', fontSize: 14, color: '#49454f' }}>{String(p.subtitle)}</span>}
  </span>
);
const checkbox = (on: boolean, color?: string) => (
  <span aria-hidden style={{ width: 18, height: 18, borderRadius: 2, flexShrink: 0, boxSizing: 'border-box', border: on ? 'none' : '2px solid #49454f', background: on ? color ?? '#3f51b5' : 'transparent', color: '#fff', fontSize: 14, lineHeight: '18px', textAlign: 'center' }}>{on ? '✓' : ''}</span>
);
const num = (value: PropValue) => (typeof value === 'number' ? value : undefined);
/** CSS object-position for a Flutter Alignment name such as topLeft or center. */
const imagePosition = (alignment: PropValue) => {
  const name = String(alignment ?? 'center');
  const y = name.startsWith('top') ? 'top' : name.startsWith('bottom') ? 'bottom' : 'center';
  const x = /Left$/.test(name) ? 'left' : /Right$/.test(name) ? 'right' : 'center';
  return `${x} ${y}`;
};
/** A Container gradient as CSS: the angle runs clockwise from left-to-right, so CSS adds 90°. */
const gradientCss = (p: Record<string, PropValue>) => {
  if (p.gradient === 'none' || p.gradient === undefined || gradientProblem(p.gradientStops)) return undefined;
  const entries = gradientStops(p.gradientStops);
  // Without stops, colors spread evenly, as in Flutter.
  const at = (index: number) => entries[index].stop ?? index / (entries.length - 1);
  if (p.gradient === 'radial') {
    const [y, x] = String(p.gradientCenter).replace(/([a-z])([A-Z])/, '$1 $2').toLowerCase().split(' ');
    // Flutter's radius is a fraction of the shortest side; closest-side is half of it from the center.
    const scale = Number(p.gradientRadius) * 2;
    return `radial-gradient(circle closest-side at ${x ? `${x} ${y}` : 'center'}, ${entries.map((entry, index) => `${css(entry.color)} ${at(index) * scale * 100}%`).join(', ')})`;
  }
  return `linear-gradient(${Number(p.gradientAngle) + 90}deg, ${entries.map((entry, index) => `${css(entry.color)} ${at(index) * 100}%`).join(', ')})`;
};

/** A #RRGGBB(AA) color as CSS; theme colors are resolved by the component, which knows the theme. */
const css = (value: PropValue) => (typeof value === 'string' ? value : undefined);

/**
 * Where a widget is drawn: its page or component, the parameter values in effect, and, inside a placed
 * component, the instance that takes every click so the component's own widgets stay out of this page.
 */
type Scope = { page: Page; params: Record<string, Scalar>; instance?: string; depth: number; fills?: { bySlot: Record<string, string>; builders: Record<string, string>; outer: Scope } };

/**
 * What the canvas shows for a field of a list item, which has no value until the app loads the list: the field's last
 * key in braces, such as {price} for $.quote.price, or the item's name for the whole item. Short, so rows keep their shape.
 */
export function itemPlaceholder(item: string, path: string): string {
  const key = /([A-Za-z_][A-Za-z0-9_]*)(?:\[\d+\])*$/.exec(path.replace(/^\$\.?/, ''))?.[1];
  return `{${key ?? item}}`;
}

/** The parameter values a component shows: what the instance passes (a variable's initial value, an item's field name) or the default. */
function paramValues(document: BuilderDocument, outer: Scope, componentId: string, args: Record<string, unknown> | undefined): Record<string, Scalar> {
  const component = document.components?.find((candidate) => candidate.id === componentId);
  return Object.fromEntries((component?.params ?? []).map((param) => {
    const arg = args?.[param.name] as Record<string, unknown> | undefined;
    if (arg && 'literal' in arg) return [param.name, arg.literal as Scalar];
    if (arg && 'item' in arg) return [param.name, itemPlaceholder(String(arg.item), String(arg.path))];
    if (arg && 'variable' in arg) {
      const ref = arg.variable as { scope: 'page' | 'app' | 'param' | 'auth' | 'env'; name: string };
      return [param.name, ref.scope === 'param' ? outer.params[ref.name] ?? param.initial : findVariable(document, ref, outer.page)?.initial ?? param.initial];
    }
    return [param.name, param.initial];
  }));
}

/** A fast preview glyph. Unmapped Material names stay explicit instead of becoming a misleading Star. */
function IconOf({ name, size = 20, label }: { name: string; size?: number; label?: string }) {
  const Icon = iconMap[name as keyof typeof iconMap];
  if (Icon) return <Icon size={size} aria-label={label} aria-hidden={label ? undefined : true} />;
  return <span aria-label={label} aria-hidden={label ? undefined : true} style={{ fontSize: Math.min(size, 14), lineHeight: 1, maxWidth: size * 2, overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>;
}

export function LayoutPreview({ document, page, selected, hint, issues, onSelect, viewport, insets = { top: 0, bottom: 0 }, keyboard = 0, assets }: {
  document: BuilderDocument; page: Page; selected?: string; hint?: DropHint; issues?: ReadonlySet<string>; onSelect: (id: string) => void;
  /** Project asset path → image URL, for asset images. */
  assets?: ReadonlyMap<string, string>;
  /** The logical size of the canvas device. */
  viewport: { width: number; height: number };
  /** Status bar and home indicator insets of the canvas device, applied as the page's SafeArea and app bar do. */
  insets?: { top: number; bottom: number };
  /** Height of the on-screen keyboard preview; the page resizes to avoid it, as Scaffold does by default. */
  keyboard?: number;
}) {
  // Theme colors resolve to their value in the mode the app starts in; every color below goes through this.
  const css = (value: PropValue) => (typeof value === 'string' ? resolveColor(document.theme, value) : undefined);
  const breakpoints = breakpointsOf(document);
  const frameWidth = viewport.width;
  const size = screenSizeAt(breakpoints, frameWidth);
  const top: Scope = { page, params: Object.fromEntries((page.params ?? []).map((param) => [param.name, param.initial])), depth: 0 };
  // Flutter passes a loose width to a size-less box, so a box around a full-width Row takes the full width, as at runtime.
  const fillsWidth = (id: string): boolean => {
    const widget = document.widgets[id];
    if (!widget) return false;
    if (widget.type === 'Row') return (widget.props.mainAxisSize ?? 'max') === 'max';
    if (['Container', 'Padding', 'Card'].includes(widget.type)) return (widget.props.width ?? null) === null && widget.children.some(fillsWidth);
    return false;
  };
  function node(id: string, parentAxis?: 'row' | 'column', scope: Scope = top): ReactNode {
    const widget = document.widgets[id];
    if (!widget) return null;
    // Responsive visibility: hidden at the canvas device's screen size, as the app hides it.
    if (widget.hiddenOn?.includes(size)) return null;
    const def = widgetDef(widget.type);
    const p: Record<string, PropValue> = { ...Object.fromEntries(def?.props.map((prop) => [prop.name, prop.default]) ?? []), ...widget.props };
    // Responsive values show the canvas device's screen size.
    for (const name of Object.keys(widget.responsive ?? {})) p[name] = responsiveValueAt(widget, name, size, p[name]);
    // Bound properties preview with the variable's initial value as the app starts, or the component value passed in.
    const initialOf = (ref: VarRef): Scalar | undefined => {
      const variable = findVariable(document, ref, scope.page);
      const whole = ref.scope === 'param' ? scope.params[ref.name] : undefined;
      const type = ref.field ? findVariable(document, { scope: ref.scope, name: ref.name }, scope.page)?.type : undefined;
      const initial = whole === undefined ? variable?.initial : ref.field && type ? fieldValueAt(document, type, whole, ref.field) : whole;
      // A list shows as the app does: its items, separated by commas.
      return variable && isListType(variable.type) ? (listItems(initial) ?? []).map(String).join(', ') : initial;
    };
    for (const [name, ref] of Object.entries(widget.bindings ?? {})) {
      const initial = initialOf(ref);
      if (initial !== undefined) p[name] = typeof def?.props.find((prop) => prop.name === name)?.default === 'string' ? String(initial) : initial;
    }
    // Conditional values preview the first case that holds with initial state; a case the app decides at runtime is skipped.
    for (const [name, cases] of Object.entries(widget.conditional ?? {})) {
      const match = cases.find((entry) => evaluateCondition(entry.condition, (source) => ('literal' in source ? source.literal : 'variable' in source ? initialOf(source.variable) : undefined)) === true);
      if (match) p[name] = match.value;
    }
    // Item fields have no value until the app loads the list, so text shows which field it reads.
    for (const [name, binding] of Object.entries(widget.itemBindings ?? {})) {
      if (typeof def?.props.find((prop) => prop.name === name)?.default === 'string') p[name] = itemPlaceholder(binding.item, binding.path);
    }
    const hidden = widget.visibleWhen ? initialOf(widget.visibleWhen) === false : false;
    const kids = (axis?: 'row' | 'column') => widget.children.map((child) => <Fragment key={child}>{node(child, axis, scope)}</Fragment>);
    const inside = Boolean(scope.instance);
    const chosen = !inside && id === selected;
    const hinted = !inside && hint?.targetId === id ? hint.position : undefined;
    const edge = parentAxis === 'row' ? (hinted === 'before' ? 'inset 3px 0 0 #6f86e6' : 'inset -3px 0 0 #6f86e6') : (hinted === 'before' ? 'inset 0 3px 0 #6f86e6' : 'inset 0 -3px 0 #6f86e6');
    const frame: CSSProperties = {
      opacity: hidden ? 0.35 * (widget.opacity ?? 1) : widget.opacity,
      // A widget with a layout issue keeps a red dashed outline until it is selected.
      outline: hinted === 'inside' ? '2px dashed #6f86e6' : chosen ? '2px solid #6f86e6' : !inside && issues?.has(id) ? '2px dashed #d32f2f' : undefined,
      outlineOffset: chosen || hinted === 'inside' || (!inside && issues?.has(id)) ? -2 : undefined, minWidth: 0,
      boxShadow: hinted && hinted !== 'inside' ? edge : undefined,
    };
    // Widgets of a placed component are not on this page: they carry no ID, and clicks reach the instance.
    const props = inside ? { style: frame } : {
      'data-widget-id': id, 'data-issue': issues?.has(id) ? 'true' : undefined, 'data-repeat': widget.query?.item,
      title: widget.query ? `${def?.label} · repeats its child for each ${widget.query.item}` : def?.label, style: frame,
      onClick: (event: React.MouseEvent) => { event.stopPropagation(); onSelect(id); },
    };
    // Empty containers keep a visible drop area, like the reference canvas.
    const empty: CSSProperties = def && def.children !== 'none' && !widget.children.length ? { minHeight: 32, minWidth: 32, background: 'repeating-linear-gradient(45deg, transparent 0 6px, rgba(111,134,230,.08) 6px 12px)' } : {};
    const stretch: CSSProperties = parentAxis === 'column' ? { alignSelf: undefined } : {};
    switch (widget.type) {
      case 'Column': case 'Row': {
        const axis = widget.type === 'Column' ? 'column' : 'row';
        const emptyBody = !inside && !widget.children.length && parentOf(document, id) === page.rootId;
        return (
          <div {...props} style={{
            ...frame, display: 'flex', flexDirection: axis, gap: Number(p.spacing),
            justifyContent: justify[String(p.mainAxisAlignment)], alignItems: align[String(p.crossAxisAlignment)],
            ...(p.mainAxisSize === 'max' ? (axis === 'column' ? { minHeight: '100%' } : { width: '100%' }) : {}),
            ...(emptyBody ? { flex: 1, minHeight: '100%', justifyContent: 'center', alignItems: 'center' } : {}),
          }}>{emptyBody ? (
            // An empty page body is the page's drop target, as on the reference canvas.
            <span data-empty-body className="pointer-events-none flex flex-col items-center gap-3 text-center text-[15px] text-[#79747e]">
              <span className="grid size-14 place-items-center rounded-xl border-2 border-[#79747e]/70 text-3xl font-light leading-none">+</span>
              Drag widgets into {def?.label}
            </span>
          ) : kids(axis)}</div>
        );
      }
      case 'Container': {
        const [vertical, horizontal] = boxAlign[String(p.alignment)] ?? [];
        // A dashed border is drawn over the box in SVG, inside it like Flutter's painter; CSS has no dash lengths.
        const dashes = p.borderColor ? String(p.borderDash ?? '').trim() : '';
        const borderWidth = Number(p.borderWidth);
        return (
          <div {...props} style={{
            ...frame, ...stretch, ...(p.width === null && widget.children.some(fillsWidth) ? (parentAxis === 'row' ? {} : { alignSelf: 'stretch' }) : {}),
            ...(dashes && !frame.position ? { position: 'relative' } : {}),
            boxSizing: 'border-box', width: num(p.width), height: num(p.height), ...(p.clipContent ? { overflow: 'clip' } : {}),
            background: gradientCss(p) ?? css(p.color), padding: sidesCss(p, 'padding'), margin: sidesCss(p, 'margin'), borderRadius: cornersCss(p, 'borderRadius'),
            border: p.borderColor && !dashes ? `${p.borderWidth}px solid ${css(p.borderColor)}` : undefined,
            // Flutter's blur radius is about half the CSS blur length.
            boxShadow: frame.boxShadow ?? (p.shadowColor ? [
              `${p.shadowOffsetX}px ${p.shadowOffsetY}px ${Number(p.shadowBlur)}px ${p.shadowSpread}px ${css(p.shadowColor)}`,
              ...(shadowList(p.moreShadows) ?? []).map((extra) => `${extra.x}px ${extra.y}px ${extra.blur}px ${extra.spread}px ${css(extra.color)}`),
            ].join(', ') : undefined),
            ...(vertical ? { display: 'flex', flexDirection: 'column', justifyContent: vertical, alignItems: horizontal } : {}),
          }}>
            {kids()}
            {dashes && borderWidth > 0 && (
              <DashedBorder color={css(p.borderColor) ?? 'none'} width={borderWidth} dashes={dashes.split(/[\s,]+/).join(' ')} corners={cornerNames.map((name) => Number(p[`borderRadius${name}`] ?? p.borderRadius)) as Corners} />
            )}
          </div>
        );
      }
      case 'Stack': {
        const [vertical, horizontal] = stackAlign[String(p.alignment)] ?? ['flex-start', 'flex-start'];
        return (
          <div {...props} style={{ ...frame, ...empty, position: 'relative', display: 'grid', alignItems: vertical, justifyItems: horizontal, ...(p.fit === 'expand' ? { flex: 1, alignSelf: 'stretch' } : {}) }}>
            {widget.children.map((child) => <div key={child} style={{ gridArea: '1 / 1', ...(document.widgets[child]?.type === 'Positioned' ? { position: 'absolute', inset: 0, pointerEvents: 'none' } : {}) }}>{node(child, undefined, scope)}</div>)}
          </div>
        );
      }
      case 'Positioned':
        return (
          // Positioned gives its child tight constraints when both edges or a size are set, so the child fills the box (a grid cell stretches it).
          <div {...props} style={{ ...frame, position: 'absolute', pointerEvents: 'auto', left: num(p.left), top: num(p.top), right: num(p.right), bottom: num(p.bottom), width: num(p.width), height: num(p.height), display: 'grid', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)' }}>{kids()}</div>
        );
      case 'Align': {
        const [vertical, horizontal] = boxAlign[String(p.alignment)] ?? ['center', 'center'];
        return <div {...props} style={{ ...frame, display: 'flex', flexDirection: 'column', justifyContent: vertical, alignItems: horizontal, alignSelf: 'stretch', flex: parentAxis ? undefined : 1 }}>{kids()}</div>;
      }
      case 'ListView': {
        const horizontal = p.direction === 'horizontal';
        return <div {...props} style={{ ...frame, ...empty, display: 'flex', flexDirection: horizontal ? 'row' : 'column', gap: Number(p.spacing), padding: Number(p.padding), overflow: 'auto', alignSelf: 'stretch', height: horizontal ? Number(p.height) : frame.height }}>{kids(horizontal ? 'row' : 'column')}</div>;
      }
      case 'PageView': {
        // Shows the initial page, or the page holding the selection, with its indicator dot.
        const vertical = p.direction === 'vertical';
        const count = widget.children.length;
        let shown = Math.min(p.activePage === null || p.activePage === undefined ? Number(p.initialPage) : Number(p.activePage), Math.max(0, count - 1));
        for (let current = selected; current; current = parentOf(document, current)) {
          const at = widget.children.indexOf(current);
          if (at >= 0) { shown = at; break; }
        }
        const [width, height, factor] = [Number(p.dotWidth), Number(p.dotHeight), Number(p.expansionFactor)];
        const outline = p.indicatorOutline === true;
        // Alignment -1..1 maps to the start, center and end of the page view, as Flutter's Alignment does.
        const place = (value: unknown) => `${((Number(value) + 1) / 2) * 100}%`;
        return (
          <div {...props} data-page-view-page={count ? shown : undefined} style={{ ...frame, ...empty, alignSelf: 'stretch', height: Number(p.height), padding: sidesCss(p, 'margin'), boxSizing: 'border-box', position: 'relative', display: 'grid', gridTemplate: '100% / 100%', overflow: 'hidden' }}>
            <div style={{ minHeight: 0, minWidth: 0, display: 'grid', gridTemplate: '100% / 100%' }}>{count > 0 && node(widget.children[shown], undefined, scope)}</div>
            {p.showIndicator === true && count > 0 && (
              <div aria-hidden data-page-indicator style={{ position: 'absolute', left: place(p.indicatorX), top: place(p.indicatorY), transform: `translate(-${place(p.indicatorX)}, -${place(p.indicatorY)})`, padding: sidesCss(p, 'indicatorPadding'), display: 'flex', flexDirection: vertical ? 'column' : 'row', alignItems: 'center', pointerEvents: 'none' }}>
                {/* Pages from a list are unknown until it loads; three dots stand for them. */}
                {Array.from({ length: widget.query ? 3 : count }, (_, index) => (
                  <span key={index} style={{ margin: vertical ? `${Number(p.dotSpacing) / 2}px 0` : `0 ${Number(p.dotSpacing) / 2}px`, borderRadius: Number(p.dotRadius), boxSizing: 'border-box',
                    background: index === shown ? css(p.activeIndicatorColor) : outline ? 'transparent' : css(p.indicatorColor), border: outline && index !== shown ? `1px solid ${css(p.indicatorColor)}` : undefined,
                    width: !vertical && index === shown ? width * factor : width, height: vertical && index === shown ? height * factor : height }} />
                ))}
              </div>
            )}
          </div>
        );
      }
      case 'TabBar': {
        // The tab row over the view of the active tab: the canvas's active tab, the tab holding the selection, or the initial one.
        const labels = String(p.labels).split('\n');
        const count = widget.children.length;
        let shown = Math.min(p.activeTab === null || p.activeTab === undefined ? Number(p.initialIndex) : Number(p.activeTab), Math.max(0, count - 1));
        for (let current = selected; current; current = parentOf(document, current)) {
          const at = widget.children.indexOf(current);
          if (at >= 0) { shown = at; break; }
        }
        const accent = css(p.indicatorColor) ?? css(p.labelColor) ?? css(document.theme?.seedColor ?? '#3F51B5');
        return (
          <div {...props} data-tab-bar-tab={count ? shown : undefined} style={{ ...frame, ...empty, alignSelf: 'stretch', display: 'flex', flexDirection: 'column' }}>
            <div role="tablist" style={{ display: 'flex', borderBottom: `1px solid ${css(p.dividerColor) ?? '#e7e0ec'}`, overflow: 'hidden' }}>
              {Array.from({ length: count }, (_, index) => (
                <div key={index} role="tab" aria-selected={index === shown} style={{ flex: p.isScrollable === true ? '0 0 auto' : '1 1 0', padding: '0 16px', height: 46, display: 'grid', placeItems: 'center', position: 'relative',
                  fontSize: Number(p.labelFontSize), fontWeight: Number(String(p.labelFontWeight).slice(1)), color: index === shown ? (css(p.labelColor) ?? accent) : (css(p.unselectedLabelColor) ?? '#49454f'), whiteSpace: 'nowrap' }}>
                  {labels[index] ?? `Tab ${index + 1}`}
                  {index === shown && <span aria-hidden style={{ position: 'absolute', bottom: 0, height: Number(p.indicatorWeight), background: accent, left: p.indicatorSize === 'label' ? 16 : 0, right: p.indicatorSize === 'label' ? 16 : 0 }} />}
                </div>
              ))}
            </div>
            {count > 0 && (
              <div style={{ marginTop: Number(p.viewSpacing), display: 'flex', flexDirection: 'column', ...(typeof p.viewHeight === 'number' && { height: Number(p.viewHeight), overflow: 'hidden' }) }}>
                {node(widget.children[shown], undefined, scope)}
              </div>
            )}
          </div>
        );
      }
      case 'GridView':
        return (
          <div {...props} style={{ ...frame, ...empty, display: 'grid', gridTemplateColumns: `repeat(${Number(p.crossAxisCount)}, minmax(0, 1fr))`, rowGap: Number(p.mainAxisSpacing), columnGap: Number(p.crossAxisSpacing), padding: Number(p.padding), alignSelf: 'stretch' }}>
            {widget.children.map((child) => <div key={child} style={{ aspectRatio: String(p.childAspectRatio), display: 'grid', gridTemplate: '100% / 100%', minWidth: 0, overflow: 'hidden' }}>{node(child, undefined, scope)}</div>)}
          </div>
        );
      case 'Wrap':
        return <div {...props} style={{ ...frame, ...empty, display: 'flex', flexWrap: 'wrap', flexDirection: p.direction === 'vertical' ? 'column' : 'row', columnGap: Number(p.spacing), rowGap: Number(p.runSpacing), justifyContent: justify[String(p.alignment)], alignItems: align[String(p.crossAxisAlignment)] }}>{kids()}</div>;
      case 'Card':
        return <div {...props} style={{ ...frame, background: css(p.color) ?? '#f7f2fa', borderRadius: cornersCss(p, 'borderRadius'), margin: sidesCss(p, 'margin'), boxShadow: frame.boxShadow ?? (Number(p.elevation) > 0 ? `0 ${Math.min(8, Number(p.elevation))}px ${Math.min(16, Number(p.elevation) * 2)}px rgba(0,0,0,.2)` : undefined), overflow: 'hidden' }}>{kids()}</div>;
      case 'Flexible': return <div {...props} style={{ ...frame, flex: `${p.flex} 1 ${p.fit === 'tight' ? '0' : 'auto'}`, display: 'flex', flexDirection: 'column' }}>{kids()}</div>;
      case 'Spacer': return <div {...props} style={{ ...frame, flex: `${p.flex} 1 0`, minHeight: 4, minWidth: 4 }} />;
      case 'AspectRatio': return <div {...props} style={{ ...frame, aspectRatio: String(p.aspectRatio), alignSelf: 'stretch', display: 'flex', flexDirection: 'column' }}>{kids()}</div>;
      // Form inputs show their initial state; on the design surface a click selects rather than toggles.
      case 'TextField': {
        const text = String(p.initialValue);
        return (
          <div {...props} style={{ ...frame, alignSelf: 'stretch', position: 'relative', border: `1px solid ${p.enabled === false ? '#c8c8d0' : '#79747e'}`, borderRadius: 4, padding: '14px 12px', minHeight: 48, boxSizing: 'border-box', fontSize: 15, color: p.enabled === false ? '#9e9e9e' : '#1d1b20', marginTop: 6 }}>
            {p.label !== '' && <span style={{ position: 'absolute', top: -8, left: 8, padding: '0 4px', background: '#fef7ff', fontSize: 11, color: '#49454f' }}>{String(p.label)}{p.required === true ? ' *' : ''}</span>}
            {text ? (p.obscureText ? '•'.repeat(text.length) : text) : <span style={{ color: '#79747e' }}>{String(p.hint)}</span>}
          </div>
        );
      }
      case 'CreditCardForm': {
        const borderColor = css(p.borderColor) ?? '#79747e';
        const borderWidth = Number(p.borderWidth);
        const fieldBorder = p.borderType === 'none' ? undefined : `${borderWidth}px solid ${borderColor}`;
        const fieldStyle = {
          minHeight: 48,
          boxSizing: 'border-box' as const,
          padding: `${Number(p.paddingY)}px ${Number(p.paddingX)}px`,
          border: p.borderType === 'outline' ? fieldBorder : undefined,
          borderBottom: p.borderType === 'underline' ? fieldBorder : undefined,
          borderRadius: p.borderType === 'outline' ? cornersCss(p, 'borderRadius') : undefined,
          background: p.filled ? (css(p.fillColor) ?? '#ffffff') : undefined,
          color: css(p.textColor) ?? '#1d1b20',
          fontSize: Number(p.fontSize),
          fontWeight: Number(String(p.fontWeight).slice(1)),
          fontFamily: p.fontFamily ? String(p.fontFamily) : undefined,
          lineHeight: Number(p.lineHeight),
          letterSpacing: Number(p.letterSpacing),
          textAlign: (String(p.textAlign) === 'start' ? 'left' : String(p.textAlign) === 'end' ? 'right' : 'center') as CSSProperties['textAlign'],
          width: '100%',
        };
        const field = (label: string, hidden: boolean) => <div style={fieldStyle}><span style={{ opacity: 0.85 }}>{label}</span>{hidden && <span aria-hidden style={{ marginLeft: 8, letterSpacing: 2 }}>••••</span>}</div>;
        return (
          <div {...props} style={{ ...frame, alignSelf: 'stretch', display: 'flex', flexDirection: 'column', gap: Number(p.lineSpacing) }}>
            {field('Card number', p.obscureCardNumber === true)}
            <div style={{ display: 'flex', gap: Number(p.lineSpacing) }}>
              <div style={{ flex: 1 }}>{field('Expiration date', false)}</div>
              <div style={{ flex: 1 }}>{field('CVV', p.obscureCvv === true)}</div>
            </div>
          </div>
        );
      }
      case 'Switch': case 'SwitchListTile': {
        const on = p.initialValue === true;
        const track = <span aria-hidden style={{ width: 52, height: 32, borderRadius: 16, flexShrink: 0, boxSizing: 'border-box', background: on ? css(p.activeTrackColor) ?? '#3f51b5' : '#e7e0ec', border: on ? undefined : '2px solid #79747e', display: 'flex', alignItems: 'center', justifyContent: on ? 'flex-end' : 'flex-start', padding: 4 }}><span style={{ width: on ? 24 : 16, height: on ? 24 : 16, borderRadius: 12, background: on ? '#fff' : '#79747e' }} /></span>;
        if (widget.type === 'Switch') return <div {...props} style={{ ...frame, display: 'inline-flex' }}>{track}</div>;
        return <div {...props} style={{ ...frame, alignSelf: 'stretch', display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px' }}>{tileText(p)}{track}</div>;
      }
      case 'Checkbox': case 'CheckboxListTile': {
        const box = checkbox(p.initialValue === true, css(p.activeColor));
        if (widget.type === 'Checkbox') return <div {...props} style={{ ...frame, display: 'inline-flex', padding: 11 }}>{box}</div>;
        const leading = p.controlAffinity === 'leading';
        return <div {...props} style={{ ...frame, alignSelf: 'stretch', display: 'flex', alignItems: 'center', gap: 16, padding: '8px 16px' }}>{leading && box}{tileText(p)}{!leading && box}</div>;
      }
      case 'CheckboxGroup': {
        const checked = new Set(optionList(p.initialValues));
        return <div {...props} style={{ ...frame, alignSelf: 'stretch' }}>{optionList(p.options).map((option) => <div key={option} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px' }}><span style={{ flex: 1 }}>{option}</span>{checkbox(checked.has(option), css(p.activeColor))}</div>)}</div>;
      }
      case 'RadioButton':
        return (
          <div {...props} style={{ ...frame, alignSelf: 'stretch' }}>
            {optionList(p.options).map((option) => (
              <div key={option} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px' }}>
                <span aria-hidden style={{ width: 20, height: 20, borderRadius: 10, boxSizing: 'border-box', border: `2px solid ${p.initialValue === option ? '#3f51b5' : '#49454f'}`, display: 'grid', placeItems: 'center' }}>{p.initialValue === option && <span style={{ width: 10, height: 10, borderRadius: 5, background: '#3f51b5' }} />}</span>
                {option}
              </div>
            ))}
          </div>
        );
      case 'ChoiceChips':
        return (
          <div {...props} style={{ ...frame, display: 'flex', flexWrap: 'wrap', gap: Number(p.spacing) }}>
            {optionList(p.options).map((option) => <span key={option} style={{ height: 32, padding: '0 16px', borderRadius: 8, display: 'inline-flex', alignItems: 'center', fontSize: 14, boxSizing: 'border-box', border: p.initialValue === option ? 'none' : '1px solid #79747e', background: p.initialValue === option ? '#e8def8' : 'transparent' }}>{p.initialValue === option ? '✓ ' : ''}{option}</span>)}
          </div>
        );
      case 'Dropdown':
        return (
          <div {...props} style={{ ...frame, alignSelf: 'stretch', display: 'flex', alignItems: 'center', minHeight: 48, borderBottom: '1px solid #79747e', fontSize: 16 }}>
            <span style={{ flex: 1, color: p.initialValue ? '#1d1b20' : '#79747e' }}>{p.initialValue ? String(p.initialValue) : String(p.hint)}</span><span aria-hidden>▾</span>
          </div>
        );
      case 'CountController': {
        const circle = p.shape === 'circle';
        const icon = { remove: '−', add: '+' } as Record<string, string>;
        const iconStyle = { fontSize: Number(p.iconSize), color: css(p.iconColor) ?? '#1D1B20', width: 48, textAlign: 'center' as const };
        const countTextStyle = {
          color: css(p.textColor) ?? '#1D1B20', fontSize: Number(p.fontSize), fontWeight: Number(String(p.fontWeight).slice(1)),
          fontFamily: p.fontFamily ? String(p.fontFamily) : undefined, lineHeight: num(p.lineHeight), letterSpacing: Number(p.letterSpacing),
          textAlign: String(p.textAlign ?? 'center') as CSSProperties['textAlign'],
        };
        return (
          <div {...props} style={{ ...frame, width: Number(p.width), height: Number(p.height), flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: css(p.fillColor) ?? '#FFFFFF',
            backgroundImage: gradientCss(p), border: Number(p.borderWidth) > 0 ? `${Number(p.borderWidth)}px solid ${css(p.borderColor) ?? '#79747E'}` : undefined,
            borderRadius: circle ? '50%' : cornersCss(p, 'borderRadius'), boxSizing: 'border-box', overflow: 'hidden',
            boxShadow: Number(p.elevation) > 0 ? `0 ${Math.min(6, Number(p.elevation))}px ${Math.min(12, Number(p.elevation) * 2)}px rgba(0,0,0,.25)` : undefined }}>
            <span style={iconStyle}>{icon[String(p.decrementIcon)] ?? String(p.decrementIcon)}</span>
            <span style={countTextStyle}>{widget.bindings?.initialValue ? `{${widget.bindings.initialValue.name}}` : String(p.initialValue)}</span>
            <span style={iconStyle}>{icon[String(p.incrementIcon)] ?? String(p.incrementIcon)}</span>
          </div>
        );
      }
      case 'RatingBar': {
        const rating = widget.bindings?.initialValue ? 0 : Number(p.initialValue);
        const size = Number(p.iconSize);
        const stars = Array.from({ length: Number(p.iconCount) }, (_, index) => {
          const fill = Math.min(1, Math.max(0, rating - index));
          return (
            <span key={index} style={{ position: 'relative', width: size, height: size, margin: Number(p.iconPadding), fontSize: size, lineHeight: 1, color: css(p.unratedColor) ?? '#E0E0E0' }} aria-hidden>
              ★<span style={{ position: 'absolute', inset: 0, width: `${fill * 100}%`, overflow: 'hidden', color: css(p.ratedColor) ?? '#FFA000' }}>★</span>
            </span>
          );
        });
        return <div {...props} data-rating={rating} style={{ ...frame, display: 'flex', flexDirection: p.axis === 'vertical' ? 'column' : 'row', alignSelf: 'flex-start' }}>{stars}</div>;
      }
      case 'Slider': {
        const ratio = (Number(p.initialValue) - Number(p.min)) / (Number(p.max) - Number(p.min));
        const active = css(p.activeColor) ?? '#3f51b5';
        return (
          <div {...props} style={{ ...frame, alignSelf: 'stretch', height: 48, padding: '0 24px', display: 'flex', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, height: 4, borderRadius: 2, background: '#e7e0ec' }}>
              <div style={{ width: `${ratio * 100}%`, height: '100%', borderRadius: 2, background: active }} />
              <div style={{ position: 'absolute', top: -8, left: `calc(${ratio * 100}% - 10px)`, width: 20, height: 20, borderRadius: 10, background: active }} />
            </div>
          </div>
        );
      }
      case 'Padding': return <div {...props} style={{ ...frame, padding: sidesCss(p, 'padding') }}>{kids()}</div>;
      // A Form adds no layout of its own.
      case 'Form': return <div {...props} style={{ ...frame, display: 'flex', flexDirection: 'column', alignSelf: 'stretch' }}>{kids()}</div>;
      case 'Center': return <div {...props} style={{ ...frame, display: 'flex', justifyContent: 'center', alignItems: 'center', flex: parentAxis ? undefined : 1 }}>{kids()}</div>;
      case 'SizedBox': return <div {...props} style={{ ...frame, width: num(p.width), height: num(p.height), flexShrink: 0 }}>{kids()}</div>;
      case 'Expanded': return <div {...props} style={{ ...frame, flex: `${p.flex} 1 0`, display: 'flex', flexDirection: 'column' }}>{kids()}</div>;
      case 'SingleChildScrollView':
        return <div {...props} style={{ ...frame, overflow: 'auto', display: 'flex', flexDirection: p.direction === 'horizontal' ? 'row' : 'column' }}>{kids()}</div>;
      case 'Text':
        return (
          <span {...props} style={{
            ...frame, display: num(p.maxLines) ? '-webkit-box' : 'block', fontSize: Number(p.fontSize), fontWeight: Number(String(p.fontWeight).slice(1)),
            color: css(p.color) ?? '#1c1b1f', textAlign: p.textAlign === 'start' ? 'left' : p.textAlign === 'end' ? 'right' : (p.textAlign as CSSProperties['textAlign']),
            whiteSpace: 'pre-wrap', overflow: num(p.maxLines) ? 'hidden' : undefined, WebkitLineClamp: num(p.maxLines), WebkitBoxOrient: num(p.maxLines) ? 'vertical' : undefined,
            lineHeight: num(p.lineHeight) ?? 1.3, fontFamily: p.fontFamily ? `"${String(p.fontFamily)}", system-ui, sans-serif` : undefined,
          }}>{String(p.text)}</span>
        );
      case 'Icon': {
        return <span {...props} style={{ ...frame, display: 'inline-flex', color: css(p.color) ?? '#49454f' }}><IconOf name={String(p.icon)} size={Number(p.size)} label={String(p.semanticLabel || p.icon)} /></span>;
      }
      case 'Image': {
        const url = p.source === 'asset' ? assets?.get(String(p.asset)) : undefined;
        if (url && (Number(p.zoom) > 1 || p.focusX !== null || p.focusY !== null)) {
          const focus = `${(num(p.focusX) ?? 0.5) * 100}% ${(num(p.focusY) ?? 0.5) * 100}%`;
          return (
            <div {...props} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? '100%', overflow: 'hidden', borderRadius: num(p.borderRadius) }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={String(p.semanticLabel || '')} draggable={false} style={{ width: '100%', height: '100%', display: 'block', objectFit: 'cover', objectPosition: focus, transform: `scale(${Number(p.zoom)})`, transformOrigin: focus }} />
            </div>
          );
        }
        if (url) {
          return (
            // A project asset read into a data URL; next/image cannot optimize it.
            // eslint-disable-next-line @next/next/no-img-element
            <img {...props} src={url} alt={String(p.semanticLabel || '')} draggable={false}
              style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? '100%', objectFit: p.fit === 'fitWidth' || p.fit === 'fitHeight' ? 'contain' : p.fit === 'none' ? 'none' : (p.fit as CSSProperties['objectFit']), objectPosition: imagePosition(p.alignment), borderRadius: num(p.borderRadius), display: 'block' }} />
          );
        }
        return (
          <div {...props} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? 120, background: '#e7e0ec', display: 'grid', placeItems: 'center', color: '#625b71', fontSize: 11, overflow: 'hidden' }}>
            <span style={{ display: 'grid', placeItems: 'center', gap: 4, padding: 4, textAlign: 'center' }}><ImageIcon size={20} />{p.source === 'asset' ? `Asset ${String(p.asset)} (loading or missing)` : 'Network image (shown in Flutter Web)'}</span>
          </div>
        );
      }
      case 'MediaDisplay': {
        const path = String(p.mediaPath ?? '').trim();
        const looksLikeVideo = /\.(mp4|mov|webm|m3u8|avi|mkv)(\?.*)?$/i.test(path);
        const unsupported = p.mediaType === 'video' || p.mediaType === 'unsupported' || (p.mediaType === 'auto' && looksLikeVideo);
        const unsupportedText = p.mediaType === 'video' || looksLikeVideo ? 'Video media needs a player integration' : 'Unsupported media type';
        if (unsupported || !path) {
          return <div {...props} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? 120, display: 'grid', placeItems: 'center', padding: 12, boxSizing: 'border-box', background: '#f1f0f4', border: '1px solid #79747e', borderRadius: num(p.borderRadius), color: '#49454f', textAlign: 'center' }}>{path ? unsupportedText : 'No media path'}</div>;
        }
        return (
          <div {...props} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? 120, overflow: 'hidden', borderRadius: num(p.borderRadius), background: '#e7e0ec' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={path} alt={String(p.semanticLabel || '')} draggable={false} style={{ width: '100%', height: '100%', display: 'block', objectFit: p.fit === 'fitWidth' || p.fit === 'fitHeight' ? 'contain' : p.fit === 'none' ? 'none' : (p.fit as CSSProperties['objectFit']), objectPosition: imagePosition(p.alignment) }} />
          </div>
        );
      }
      case 'LottieAnimation': {
        const path = String(p.path ?? '').trim();
        const source = String(p.source ?? 'network');
        const mode = String(p.animationType ?? 'loop');
        const state = p.autoAnimate === false ? 'Paused on first frame' : mode === 'once' ? 'Plays once' : mode === 'boomerang' ? 'Loops forward and backward' : 'Loops continuously';
        return (
          <div {...props} data-lottie-source={source} data-lottie-mode={mode} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? 120, display: 'grid', placeItems: 'center', padding: 12, boxSizing: 'border-box', background: '#f1f0f4', border: '1px solid #79747e', borderRadius: 8, color: '#49454f', textAlign: 'center' }}>
            <div><strong>Lottie animation</strong><br />{path || 'No animation path'}<br /><small>{state} · {source === 'asset' ? 'asset' : 'network'} source</small></div>
          </div>
        );
      }
      case 'RiveAnimation': {
        const path = String(p.path ?? '').trim();
        const source = String(p.source ?? 'network');
        const stateMachine = String(p.stateMachine ?? '').trim();
        const state = p.autoAnimate === false ? 'Paused' : 'Auto animating';
        return (
          <div {...props} data-rive-source={source} data-rive-state-machine={stateMachine || undefined} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? 120, display: 'grid', placeItems: 'center', padding: 12, boxSizing: 'border-box', background: '#f1f0f4', border: '1px solid #79747e', borderRadius: 8, color: '#49454f', textAlign: 'center' }}>
            <div><strong>Rive animation</strong><br />{path || 'No animation path'}<br /><small>{state} · {source === 'asset' ? 'asset' : 'network'} source{stateMachine ? ` · ${stateMachine}` : ''}</small></div>
          </div>
        );
      }
      case 'VectorPath': {
        // The same path commands the generated CustomPaint uses; SVG reads M, L, C and Z identically.
        const gradientId = `vf-gradient-${id}`;
        const stops = p.gradient === 'linear' ? gradientStops(p.gradientStops) : [];
        const color = (value: string) => (value.length === 9 ? { stopColor: value.slice(0, 7), stopOpacity: parseInt(value.slice(7), 16) / 255 } : { stopColor: value });
        return (
          <svg {...props} width={p.fit === 'width' ? '100%' : Number(p.width)} height={Number(p.height)} viewBox={`0 0 ${Number(p.width)} ${Number(p.height)}`} role="img" aria-label={String(p.semanticLabel || '') || undefined}
            preserveAspectRatio={p.fit === 'width' ? 'none' : undefined}
            style={{ ...frame, display: 'block', overflow: 'visible', flexShrink: p.fit === 'width' ? 1 : 0 }}>
            {stops.length > 0 && (
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0" gradientTransform={`rotate(${Number(p.gradientAngle)} 0.5 0.5)`}>
                  {stops.map((stop, index) => <stop key={index} offset={stop.stop ?? index / (stops.length - 1)} style={color(stop.color)} />)}
                </linearGradient>
              </defs>
            )}
            <path d={String(p.pathData)} vectorEffect={p.fit === 'width' ? 'non-scaling-stroke' : undefined} fill={stops.length ? `url(#${gradientId})` : css(p.fillColor) ?? 'none'}
              stroke={css(p.strokeColor) ?? undefined} strokeWidth={p.strokeColor ? Number(p.strokeWidth) : undefined} strokeLinecap={p.strokeCap as 'butt' | 'round' | 'square'} strokeLinejoin="round"
              strokeDasharray={p.strokeColor && String(p.dashPattern ?? '').trim() ? String(p.dashPattern).trim().split(/[\s,]+/).join(' ') : undefined} />
          </svg>
        );
      }
      case 'LineChart': {
        // The same series, scale and curve as the generated LineChartView, drawn in a 1000-wide box stretched to the width.
        const values = chartValues(p.values) ?? [];
        const height = Number(p.height);
        const inset = Number(p.lineWidth) + 6;
        const low = Math.min(...values);
        const span = Math.max(...values) - low || 1;
        const points = values.map((value, index) => [values.length > 1 ? (1000 * index) / (values.length - 1) : 500, height - inset - ((value - low) / span) * (height - 2 * inset)]);
        const line = points.map(([x, y], index) => {
          if (index === 0) return `M${x} ${y}`;
          const [px, py] = points[index - 1];
          return p.curved === false ? `L${x} ${y}` : `C${(px + x) / 2} ${py} ${(px + x) / 2} ${y} ${x} ${y}`;
        }).join(' ');
        const areaId = `vf-chart-area-${id}`;
        return (
          <svg {...props} width={typeof p.width === 'number' ? p.width : '100%'} height={height} viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none" role="img" aria-label={String(p.semanticLabel || '') || undefined}
            data-chart-values={values.join(' ')} style={{ ...frame, display: 'block', overflow: 'visible', ...(typeof p.width === 'number' ? { flex: '0 0 auto' } : { alignSelf: 'stretch' }) }}>
            {p.areaColor != null && points.length > 1 && (
              <>
                <defs>
                  <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={css(p.areaColor)} />
                    <stop offset="1" stopColor={css(p.areaColor)} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <path d={`${line} L${points.at(-1)![0]} ${height} L${points[0][0]} ${height} Z`} fill={`url(#${areaId})`} />
              </>
            )}
            {points.length > 1 && <path d={line} fill="none" stroke={css(p.lineColor) ?? '#16A34A'} strokeWidth={Number(p.lineWidth)} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />}
            {p.showDots === true && points.map(([x, y], index) => <ellipse key={index} cx={x} cy={y} rx={Number(p.lineWidth) * 1.5 * 1000 / 375} ry={Number(p.lineWidth) * 1.5} fill={css(p.lineColor) ?? '#16A34A'} />)}
          </svg>
        );
      }
      case 'Divider': case 'VerticalDivider': {
        // The canvas approximates dash-dotted as dashed; the generated StyledDivider paints the exact pattern.
        const vertical = widget.type === 'VerticalDivider';
        const line = `${p.thickness}px ${p.lineStyle === 'dashDotted' ? 'dashed' : String(p.lineStyle ?? 'solid')} ${css(p.color) ?? '#cac4d0'}`;
        const length = num(vertical ? p.height : p.width);
        return (
          <div {...props} data-line-style={String(p.lineStyle ?? 'solid')} style={{ ...frame, display: 'flex', flexDirection: vertical ? 'column' : 'row', alignItems: 'center', justifyContent: 'center',
            ...(vertical ? { width: num(p.width) ?? 16, height: length, alignSelf: length === undefined ? 'stretch' : undefined, paddingTop: num(p.indent), paddingBottom: num(p.endIndent) }
              : { height: num(p.height) ?? 16, width: length, alignSelf: length === undefined ? 'stretch' : undefined, paddingLeft: num(p.indent), paddingRight: num(p.endIndent) }) }}>
            <div style={vertical ? { flex: 1, borderLeft: line } : { flex: 1, borderTop: line }} />
          </div>
        );
      }
      case 'Transform': {
        const kind = String(p.transformType);
        const transform = kind === 'translate' ? `translate(${Number(p.translateX)}px, ${Number(p.translateY)}px)`
          : kind === 'scale' ? `scale(${Number(p.scaleX)}, ${Number(p.scaleY)})`
            : kind === 'skew' ? `skew(${Number(p.skewX)}rad, ${Number(p.skewY)}rad)` : `rotate(${Number(p.rotate)}deg)`;
        const origin = kind === 'translate' ? undefined
          : `calc(${50 + Number(p.originX) * 50}% + ${Number(p.originOffsetX)}px) calc(${50 + Number(p.originY) * 50}% + ${Number(p.originOffsetY)}px)`;
        return <div {...props} style={{ ...frame, transform, transformOrigin: origin, display: 'flex', flexDirection: 'column' }}>{kids()}</div>;
      }
      case 'ProgressBar': {
        const value = widget.bindings?.progress ? 0.5 : Math.min(1, Math.max(0, Number(p.progress)));
        const label = widget.bindings?.text ? `{${widget.bindings.text.name}}` : String(p.text);
        const fill = css(p.progressColor) ?? '#6750A4';
        const track = css(p.backgroundColor) ?? '#E7E0EC';
        const thick = Number(p.thickness);
        const text = label && <span style={{ position: 'absolute', color: css(p.textColor) ?? '#1D1B20', fontSize: Number(p.fontSize), fontWeight: Number(String(p.fontWeight ?? 'w400').slice(1)) || 400, fontFamily: p.fontFamily ? String(p.fontFamily) : undefined, lineHeight: num(p.lineHeight), letterSpacing: Number(p.letterSpacing), textAlign: String(p.textAlign ?? 'center') as CSSProperties['textAlign'] }}>{label}</span>;
        if (p.shape === 'linear') {
          const radius = Number(p.endRadius);
          const width = p.widthPercent !== null && p.widthPercent !== undefined ? `${Number(p.widthPercent)}%` : num(p.width) ?? '100%';
          return (
            <div {...props} data-progress={value} style={{ ...frame, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', alignSelf: width === '100%' ? 'stretch' : 'flex-start', width, height: thick }}>
              <div style={{ position: 'absolute', inset: 0, borderRadius: radius, background: track, overflow: 'hidden' }}>
                <div style={{ width: `${value * 100}%`, height: '100%', borderRadius: radius, background: fill }} />
              </div>
              {text}
            </div>
          );
        }
        const size = p.diameterPercent !== null && p.diameterPercent !== undefined ? frameWidth * Number(p.diameterPercent) / 100 : Number(p.diameter);
        const r = (size - thick) / 2;
        const circumference = 2 * Math.PI * r;
        return (
          <div {...props} data-progress={value} style={{ ...frame, position: 'relative', width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <svg width={size} height={size} style={{ position: 'absolute', inset: 0, transform: `rotate(${Number(p.startAngle) - 90}deg)` }} aria-hidden>
              <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={thick} />
              {value > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={fill} strokeWidth={thick} strokeLinecap={String(p.strokeCap) as 'butt' | 'round' | 'square'} strokeDasharray={`${circumference * value} ${circumference}`} />}
            </svg>
            {text}
          </div>
        );
      }
      case 'CardFront': case 'CardBack': case 'ExpandableHeader': case 'ExpandableCollapsed': case 'ExpandableExpanded':
        return <div {...props} style={{ ...frame, ...(widget.children.length ? {} : empty), display: 'flex', flexDirection: 'column' }}>{kids()}</div>;
      case 'FlippableCard': case 'Expandable': {
        // Shows the canvas-only side or view, or the one holding the selection.
        const flip = widget.type === 'FlippableCard';
        let shown = flip ? (p.editBack === true ? 1 : 0) : (p.activeView === 'expanded' ? 2 : 1);
        for (let current = selected; current; current = parentOf(document, current)) {
          const at = widget.children.indexOf(current);
          if (at >= (flip ? 0 : 1)) { shown = at; break; }
        }
        if (flip) return <div {...props} data-card-side={shown === 1 ? 'back' : 'front'} style={{ ...frame, display: 'flex', flexDirection: 'column', alignSelf: 'flex-start' }}>{widget.children[shown] && node(widget.children[shown], undefined, scope)}</div>;
        const justify = { left: 'flex-start', center: 'center', right: 'flex-end' }[String(p.headerAlignment)];
        return (
          <div {...props} data-expandable-view={shown === 2 ? 'expanded' : 'collapsed'} style={{ ...frame, display: 'flex', flexDirection: 'column', alignSelf: 'stretch', background: css(p.backgroundColor) ?? undefined }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <div style={{ flex: 1, display: 'flex', justifyContent: justify }}>{widget.children[0] && node(widget.children[0], undefined, scope)}</div>
              {p.showIcon !== false && <span aria-hidden style={{ width: 48, textAlign: 'center', fontSize: Number(p.iconSize), color: css(p.iconColor) ?? undefined, transform: shown === 2 ? 'rotate(180deg)' : undefined }}>⌄</span>}
            </div>
            {widget.children[shown] && node(widget.children[shown], undefined, scope)}
          </div>
        );
      }
      case 'Timer': {
        const ms = Number(p.initialTime);
        const two = (value: number) => String(Math.floor(value)).padStart(2, '0');
        const format = String(p.format);
        const base = format.replace('.SS', '');
        const text = (base === 'HH:mm:ss' ? `${two(ms / 3_600_000)}:${two((ms / 60_000) % 60)}:${two((ms / 1000) % 60)}` : base === 'mm:ss' ? `${two(ms / 60_000)}:${two((ms / 1000) % 60)}` : two(ms / 1000))
          + (format.endsWith('.SS') ? `.${two((ms / 10) % 100)}` : '');
        return <span {...props} style={{ ...frame, fontSize: Number(p.fontSize), fontWeight: Number(String(p.fontWeight).slice(1)), color: css(p.color) ?? undefined, fontVariantNumeric: 'tabular-nums', alignSelf: 'flex-start' }}>{text}</span>;
      }
      case 'MouseRegion': {
        const cursors: Record<string, string | undefined> = { defer: undefined, basic: 'default', click: 'pointer', text: 'text', forbidden: 'not-allowed', wait: 'wait', progress: 'progress', help: 'help', move: 'move', grab: 'grab', grabbing: 'grabbing', precise: 'crosshair', cell: 'cell', contextMenu: 'context-menu', alias: 'alias', copy: 'copy', none: 'none', zoomIn: 'zoom-in', zoomOut: 'zoom-out', resizeLeftRight: 'ew-resize', resizeUpDown: 'ns-resize', resizeColumn: 'col-resize', resizeRow: 'row-resize' };
        return <div {...props} data-cursor={String(p.cursor)} style={{ ...frame, cursor: cursors[String(p.cursor)], display: 'flex', flexDirection: 'column', alignSelf: 'flex-start' }}>{kids()}</div>;
      }
      case 'Tooltip': {
        const message = widget.bindings?.message ? `{${widget.bindings.message.name}}` : String(p.message);
        const component = p.tooltipType === 'component' ? document.components?.find((candidate) => candidate.id === p.component) : undefined;
        return (
          <div {...props} title={message} data-tooltip-direction={String(p.direction)} style={{ ...frame, display: 'flex', flexDirection: 'column', alignSelf: 'flex-start' }}>
            {kids()}
            {component && <div data-tooltip-component style={{ marginTop: 4, border: '1px dashed #7c6fd6', borderRadius: 6, padding: 6, color: '#4b3fa8', fontSize: 11 }}>Tooltip component · {component.name}</div>}
          </div>
        );
      }
      case 'Badge': {
        const shown = widget.bindings?.showBadge ? true : p.showBadge !== false;
        const start = p.position === 'start';
        return (
          <div {...props} style={{ ...frame, position: 'relative', display: 'flex', flexDirection: 'column', alignSelf: 'flex-start' }}>
            {kids()}
            {shown && (
              <span data-badge style={{ position: 'absolute', top: Number(p.paddingY), [start ? 'left' : 'right']: Number(p.paddingX), transform: `translate(${start ? '-50%' : '50%'}, -50%)`,
                minWidth: 16, minHeight: 16, padding: '1px 4px', borderRadius: 999, background: css(p.badgeColor) ?? '#B3261E', color: css(p.textColor) ?? '#FFFFFF', fontSize: Number(p.fontSize),
                display: 'grid', placeItems: 'center', lineHeight: 1, boxShadow: Number(p.elevation) > 0 ? `0 ${Math.min(6, Number(p.elevation))}px ${Math.min(12, Number(p.elevation) * 2)}px rgba(0,0,0,.25)` : undefined }}>
                {widget.bindings?.text ? `{${widget.bindings.text.name}}` : String(p.text)}
              </span>
            )}
          </div>
        );
      }
      case 'Blur': {
        const on = widget.bindings?.applyBlur ? true : p.applyBlur !== false;
        const blur = on ? `blur(${Math.max(Number(p.sigmaX), Number(p.sigmaY))}px)` : undefined;
        const clip = String(p.clip);
        return (
          <div {...props} style={{ ...frame, display: 'flex', flexDirection: 'column', position: 'relative', overflow: clip === 'none' ? undefined : 'hidden',
            borderRadius: clip === 'circle' ? '50%' : clip === 'rectangle' ? num(p.borderRadius) : undefined,
            ...(p.backdrop ? { backdropFilter: blur } : { filter: blur }) }}>{kids()}</div>
        );
      }
      case 'Button': {
        const variant = String(p.variant);
        const filled = variant === 'filled';
        const off = p.disabled === true;
        const fill = off ? css(p.disabledBackgroundColor) ?? (variant === 'filled' || variant === 'elevated' ? '#1d1b201f' : 'transparent') : css(p.backgroundColor) ?? (filled ? '#3f51b5' : variant === 'elevated' ? '#f7f2fa' : 'transparent');
        const ink = off ? css(p.disabledForegroundColor) ?? '#1d1b2061' : css(p.foregroundColor) ?? (filled ? '#fff' : '#3f51b5');
        const elevation = num(p.elevation) ?? (variant === 'elevated' ? 1 : 0);
        const iconName = p.icon && p.icon !== 'none' ? String(p.icon) : undefined;
        return (
          <span {...props} role="button" aria-disabled={off || undefined} style={{
            ...frame, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, boxSizing: 'border-box',
            width: num(p.width) ?? (tightWidth(document, id) ? '100%' : undefined), height: num(p.height) ?? 40, flexShrink: 0,
            padding: `${num(p.paddingVertical) ?? 0}px ${num(p.paddingHorizontal) ?? 24}px`, borderRadius: num(p.borderRadius) ?? 20,
            fontSize: num(p.fontSize) ?? 14, fontWeight: Number(String(p.fontWeight).slice(1)), whiteSpace: 'nowrap', background: fill, color: ink,
            border: p.borderColor ? `${Number(p.borderWidth)}px solid ${css(p.borderColor)}` : variant === 'outlined' ? '1px solid #79747e' : undefined,
            boxShadow: frame.boxShadow ?? (elevation > 0 && !off ? `0 ${Math.min(8, elevation)}px ${Math.min(16, elevation * 2)}px rgba(0,0,0,.25)` : undefined),
          }}>{iconName && <IconOf name={iconName} size={18} />}{String(p.label)}</span>
        );
      }
      case 'CustomWidget': {
        // Developer code is not run on the design canvas; Web preview and Run show the real widget.
        const custom = document.customWidgets?.find((entry) => entry.id === p.custom);
        return (
          <div {...props} style={{ ...frame, width: num(p.width) ?? '100%', height: num(p.height) ?? 56, border: '1px dashed #7c6fd6', borderRadius: 6, background: 'rgba(124,111,214,.08)', color: '#4b3fa8', display: 'grid', placeItems: 'center', fontSize: 11, textAlign: 'center', padding: 4, overflow: 'hidden' }}>
            <span><strong>{custom?.name ?? 'Missing custom widget'}</strong><br />Your code · shown in Web preview and Run</span>
          </div>
        );
      }
      case 'ComponentInstance': {
        const component = componentOf(document, widget);
        if (!component || scope.depth > 16) return <div {...props}>Missing component</div>;
        // Child widget content belongs to the instance's page: it is drawn in that scope, where it can be selected.
        const bySlot = Object.fromEntries(widget.children.map((child) => [String(document.widgets[child]?.props.slot), child]));
        const inner: Scope = { page: asPage(component), params: paramValues(document, scope, component.id, widget.args), instance: scope.instance ?? id, depth: scope.depth + 1, fills: { bySlot, builders: widget.builders ?? {}, outer: scope } };
        return (
          <div {...props} data-component={component.name} title={inside ? undefined : `Component ${component.name}`} style={{ ...frame, display: 'flex', flexDirection: 'column', alignSelf: parentAxis === 'column' ? 'stretch' : undefined }}>
            {node(component.rootId, 'column', inner)}
          </div>
        );
      }
      case 'BuilderSlot': {
        // Inside an instance: the component it chose, with the values this placeholder passes; on the component canvas: the preview component.
        const chosenId = scope.fills ? scope.fills.builders[String(p.builder)] : (p.preview as string | null) ?? undefined;
        const chosen = document.components?.find((entry) => entry.id === chosenId);
        if (chosen && scope.depth <= 16) {
          const inner: Scope = { page: asPage(chosen), params: paramValues(document, scope, chosen.id, widget.args), instance: scope.instance ?? (scope.fills ? undefined : id), depth: scope.depth + 1 };
          return <div {...props} data-builder={String(p.builder)} style={{ ...frame, display: 'flex', flexDirection: 'column' }}>{node(chosen.rootId, 'column', inner)}</div>;
        }
        return (
          <div {...props} style={{ ...frame, border: '1px dashed #79747e', borderRadius: 6, padding: 8, fontSize: 12, color: '#49454f', textAlign: 'center' }}>Widget builder · {String(p.builder)}</div>
        );
      }
      case 'ChildSlot': {
        const fill = scope.fills?.bySlot[String(p.slot)];
        if (fill) return node(fill, parentAxis, scope.fills!.outer);
        return (
          <div {...props} style={{ ...frame, border: '1px dashed #79747e', borderRadius: 6, padding: 8, fontSize: 12, color: '#49454f', textAlign: 'center' }}>Child widget · {String(p.slot)}</div>
        );
      }
      case 'SlotFill':
        // Empty content keeps a drop area the size of a small widget.
        return <div {...props} data-child-widget={String(p.slot)} style={{ ...frame, ...empty, display: 'flex', flexDirection: 'column' }}>{kids('column')}</div>;
      case 'Carousel': {
        // The first page at its share of the width, with the next one after it, as the app starts.
        const share = `${Number(p.viewportFraction) * 100}%`;
        const shown = widget.children.slice(Math.min(Number(p.initialPage), Math.max(0, widget.children.length - 1)));
        return (
          <div {...props} style={{ ...frame, ...empty, alignSelf: 'stretch', height: Number(p.height), display: 'flex', overflow: 'hidden', paddingLeft: `${(1 - Number(p.viewportFraction)) * 50}%` }}>
            {shown.map((child, index) => <div key={child} style={{ flex: `0 0 ${share}`, width: share, display: 'flex', flexDirection: 'column', transform: index && p.enlargeCenter !== false ? 'scale(0.85)' : undefined }}>{node(child, undefined, scope)}</div>)}
          </div>
        );
      }
      case 'SwipeableStack': {
        // The first card in front of the next ones, as the app starts.
        const cards = widget.children.slice(0, Number(p.visibleCards));
        return (
          <div {...props} style={{ ...frame, ...empty, alignSelf: 'stretch', height: Number(p.height), display: 'grid', isolation: 'isolate' }}>
            {cards.map((child, depth) => <div key={child} style={{ gridArea: '1 / 1', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', zIndex: -depth, pointerEvents: depth ? 'none' : undefined, transform: depth ? `translateY(${10 * depth}px) scale(${1 - 0.05 * depth})` : undefined }}>{node(child, undefined, scope)}</div>)}
          </div>
        );
      }
      case 'StickyHeader':
        return <div {...props} style={{ ...frame, ...empty, alignSelf: 'stretch', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>{kids('column')}</div>;
      case 'Draggable': case 'DragTarget':
        return <div {...props} style={{ ...frame, ...empty, display: 'flex', flexDirection: 'column', alignSelf: undefined }}>{kids('column')}</div>;
      default: {
        const drawing = extraPreview(widget.type, p, css);
        return drawing ? <div {...props} style={{ ...frame, ...drawing.box }}>{drawing.content}</div> : <div {...props}>{widget.type}</div>;
      }
    }
  }

  if (page.component) {
    // A component is edited on its own, sized to its content like the reference component canvas.
    return (
      <div aria-label={`Component ${page.name} canvas`} data-canvas-width={frameWidth} className="flex flex-col rounded-md p-3 text-left font-sans" style={{ width: frameWidth, background: '#fef7ff', color: '#1d1b20' }}>{node(page.rootId)}</div>
    );
  }

  const root = document.widgets[page.rootId];
  const p = { ...Object.fromEntries(widgetDef('Scaffold')!.props.map((prop) => [prop.name, prop.default])), ...root.props };
  const bodyId = bodyOf(document, page.rootId);
  const part = (type: string) => root.children.find((id) => document.widgets[id]?.type === type);
  const [fab, drawer, endDrawer, bottomBar] = [part('FloatingActionButton'), part('Drawer'), part('EndDrawer'), part('BottomBar')];
  // A drawer shows over the page while it or a widget inside it is selected, as when editing it on the reference canvas.
  const within = (id: string | undefined) => {
    for (let current = selected; current && id; current = parentOf(document, current)) if (current === id) return true;
    return false;
  };
  const open = within(drawer) ? drawer : within(endDrawer) ? endDrawer : undefined;
  const fabProps = fab ? { ...Object.fromEntries(widgetDef('FloatingActionButton')!.props.map((prop) => [prop.name, prop.default])), ...document.widgets[fab].props } : undefined;
  const fabPlace = String(fabProps?.location ?? 'endFloat');
  const fabStyle: CSSProperties = {
    position: 'absolute', // Docked buttons sit on the bottom edge; top ones under the app bar.
    bottom: fabPlace.endsWith('Top') ? undefined : fabPlace.endsWith('Docked') ? 0 : 16, top: fabPlace.endsWith('Top') ? 28 : undefined,
    ...(fabPlace.startsWith('center') ? { left: '50%', transform: 'translateX(-50%)' } : fabPlace.startsWith('start') ? { left: 16 } : { right: 16 }),
  };
  const drawerProps = open ? { ...Object.fromEntries(widgetDef('Drawer')!.props.map((prop) => [prop.name, prop.default])), ...document.widgets[open].props } : undefined;
  // The app bar reaches under the status bar; without one, the body's SafeArea keeps it below. The keyboard shrinks the body.
  const safe = p.safeArea === true;
  const bodyTop = p.showAppBar === true ? 0 : safe ? insets.top : 0;
  // A tab page shows inside the navigation bar shell; with the Material style the shell's bar sits under the page.
  const tabs = navBarPages(document);
  const materialBar = Boolean(page.navBar) && tabs.length >= 2 && (document.navBarStyle ?? 'material') === 'material';
  // A bottom bar takes the bottom inset itself; the keyboard covers it, as on a phone.
  const barProps = bottomBar ? { ...Object.fromEntries(widgetDef('BottomBar')!.props.map((prop) => [prop.name, prop.default])), ...document.widgets[bottomBar].props } : undefined;
  const bodyBottom = keyboard ? keyboard : safe && !materialBar && !bottomBar ? insets.bottom : 0;
  return (
    <div data-widget-id={page.rootId} data-canvas-width={frameWidth} data-canvas-height={viewport.height} onClick={() => onSelect(page.rootId)}
      className="relative flex shrink-0 flex-col overflow-hidden text-left font-sans"
      style={{ width: frameWidth, height: viewport.height, background: css(p.backgroundColor) ?? '#fef7ff', color: '#1d1b20', fontFamily: document.theme?.fontFamily ? `"${document.theme.fontFamily}", system-ui, sans-serif` : undefined, outline: selected === page.rootId ? '2px solid #6f86e6' : undefined, outlineOffset: -2 }}>
          {p.showAppBar === true && (
            <div className="flex shrink-0 items-center gap-4 px-4 text-[22px]"
              style={{ height: 56 + insets.top, paddingTop: insets.top, background: css(p.appBarColor) ?? '#fef7ff', color: css(p.appBarForegroundColor) ?? '#1d1b20', boxShadow: p.appBarElevation ? `0 ${Math.min(Number(p.appBarElevation), 8)}px ${Number(p.appBarElevation) * 2}px rgba(0,0,0,.2)` : undefined, zIndex: 1 }}>
              {drawer && p.appBarDefaultButton !== false && <span aria-hidden className="text-2xl leading-none">≡</span>}
              <span className="min-w-0 flex-1 truncate" style={{ textAlign: p.appBarCenterTitle === true ? 'center' : undefined }}>{String(p.appBarTitle)}</span>
              {root.children.filter((id) => document.widgets[id]?.type === 'AppBarAction').map((id) => (
                <span key={id} data-widget-id={id} role="img" aria-label={`App bar action ${String(document.widgets[id].props.icon ?? 'search')}`} title={String(document.widgets[id].props.tooltip || 'App bar action')}
                  onClick={(event) => { event.stopPropagation(); onSelect(id); }}
                  className="grid size-8 place-items-center rounded-full text-base" style={{ outline: selected === id ? '2px solid #6f86e6' : undefined }}><IconOf name={String(document.widgets[id].props.icon ?? 'search')} /></span>
              ))}
              {endDrawer && !root.children.some((id) => document.widgets[id]?.type === 'AppBarAction') && <span aria-hidden className="text-2xl leading-none">≡</span>}
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-auto" style={{ paddingTop: bodyTop, marginBottom: bodyBottom }}>{bodyId && node(bodyId)}</div>
          {bottomBar && barProps && !keyboard && (
            <div data-widget-id={bottomBar} data-bottom-bar title="Bottom bar" onClick={(event) => { event.stopPropagation(); onSelect(bottomBar); }}
              className="flex shrink-0 flex-col" style={{ background: css(barProps.backgroundColor) ?? '#fef7ff', paddingBottom: barProps.safeArea === true ? insets.bottom : 0, outline: selected === bottomBar ? '2px solid #6f86e6' : undefined, outlineOffset: -2, minHeight: document.widgets[bottomBar].children.length ? undefined : 48 }}>
              {document.widgets[bottomBar].children.map((child) => <Fragment key={child}>{node(child, 'column')}</Fragment>)}
            </div>
          )}
          {materialBar && !keyboard && (
            <div role="tablist" aria-label="Navigation bar" className="flex shrink-0 items-start justify-around" style={{ height: 80 + insets.bottom, paddingTop: 12, background: '#f3edf7' }}>
              {tabs.map((tab) => (
                <span key={tab.id} role="tab" aria-selected={tab.id === page.id} className="flex flex-col items-center gap-1 text-xs font-medium" style={{ color: tab.id === page.id ? '#1d192b' : '#49454f' }}>
                  <span className="grid h-8 w-16 place-items-center rounded-full" style={{ background: tab.id === page.id ? '#e8def8' : undefined }}><IconOf name={tab.navBar!.icon} /></span>
                  {tab.navBar!.label}
                </span>
              ))}
            </div>
          )}
          {fab && fabProps && (
            <div data-widget-id={fab} title="Floating action button" onClick={(event) => { event.stopPropagation(); onSelect(fab); }}
              className="flex h-14 min-w-14 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium shadow-md"
              style={{ ...fabStyle, ...(fabStyle.bottom === 16 ? { bottom: 16 + Math.max(keyboard, insets.bottom) } : {}), background: css(fabProps.backgroundColor) ?? '#e8def8', color: css(fabProps.foregroundColor) ?? '#1d192b', outline: selected === fab ? '2px solid #6f86e6' : undefined }}>
              <IconOf name={String(fabProps.icon)} />{fabProps.label ? <span>{String(fabProps.label)}</span> : null}
            </div>
          )}
          {open && drawerProps && (
            <div className="absolute inset-0 flex" style={{ background: 'rgba(0,0,0,.32)', justifyContent: open === endDrawer ? 'flex-end' : 'flex-start' }}>
              <div data-widget-id={open} title={open === endDrawer ? 'End drawer' : 'Drawer'} onClick={(event) => { event.stopPropagation(); onSelect(open); }}
                className="flex h-full flex-col overflow-auto" style={{ width: num(drawerProps.width) ?? 304, background: css(drawerProps.backgroundColor) ?? '#f7f2fa', outline: selected === open ? '2px solid #6f86e6' : undefined, outlineOffset: -2 }}>
                {document.widgets[open].children.map((child) => <Fragment key={child}>{node(child, 'column')}</Fragment>)}
              </div>
            </div>
          )}
    </div>
  );
}
