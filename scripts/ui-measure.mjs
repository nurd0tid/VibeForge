// Runs in the page (both audits use it): overlaps, cut-off text, border escapes and invisible text, with selectors.
// What each finding means is described at the top of desktop-overlap-audit.mjs.
export const layoutFindings = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const EXCLUDE = '.monaco-editor,.xterm,canvas,iframe,video,svg,[data-overlay],[data-theme-independent-canvas],script,style,noscript,template,[aria-hidden=true],nextjs-portal';
  const LAYER = '[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=tooltip],[data-slot=popover-content],[data-slot=dropdown-menu-content],[data-slot=select-content],[data-slot=tooltip-content],[data-slot=context-menu-content],[cmdk-root],[data-sonner-toaster]';
  const srOnly = (el) => { const s = getComputedStyle(el); return s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)'; };
  const shownStyle = (el) => { for (let a = el; a && a !== document.documentElement; a = a.parentElement) { const s = getComputedStyle(a); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; } return true; };
  const clipRect = (el) => {
    let r = el.getBoundingClientRect();
    let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.position === 'fixed') break;
      const clipsX = s.overflowX !== 'visible', clipsY = s.overflowY !== 'visible';
      if (!clipsX && !clipsY) continue;
      const ar = a.getBoundingClientRect();
      if (clipsX) { box.left = Math.max(box.left, ar.left); box.right = Math.min(box.right, ar.right); }
      if (clipsY) { box.top = Math.max(box.top, ar.top); box.bottom = Math.min(box.bottom, ar.bottom); }
    }
    box.left = Math.max(box.left, 0); box.top = Math.max(box.top, 0); box.right = Math.min(box.right, vw); box.bottom = Math.min(box.bottom, vh);
    return box;
  };
  const cssPath = (el) => {
    const parts = [];
    for (let a = el; a && a !== document.body && parts.length < 6; a = a.parentElement) {
      let part = a.tagName.toLowerCase();
      if (a.id && !/^(base-ui|radix|_r_|:r)/.test(a.id)) { parts.unshift(part + '#' + CSS.escape(a.id)); break; }
      const data = [...a.attributes].find((attr) => attr.name.startsWith('data-') && !/^data-(state|slot|side|align|open|closed|starting|ending|highlighted|disabled|active|selected|orientation|panel|base-ui|focus|hover|pressed|popup|instant)/.test(attr.name));
      const aria = a.getAttribute('aria-label');
      if (data) part += '[' + data.name + (data.value && data.value.length < 40 ? '="' + data.value + '"' : '') + ']';
      else if (aria && aria.length < 50) part += '[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]';
      else if (a.parentElement) { const same = [...a.parentElement.children].filter((c) => c.tagName === a.tagName); if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(a) + 1) + ')'; }
      parts.unshift(part);
    }
    return parts.join(' > ');
  };
  const text = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const CONTROL = 'button,input:not([type=hidden]),select,textarea,a[href],[role=button],[role=tab],[role=switch],[role=checkbox],[role=radio],[role=menuitem],[role=combobox],label,[data-slot=badge],[data-capability-badges]';
  const candidates = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest(EXCLUDE)) continue;
    const isControl = el.matches(CONTROL);
    if (!isControl && !ownText(el)) continue;
    // Text inside a control is measured as the control, unless it spills out of the control's box (then it can cover
    // other controls while the control's own box stays small).
    const owner = !isControl && el.closest(CONTROL);
    if (owner) { const o = owner.getBoundingClientRect(), t = el.getBoundingClientRect(); if (t.left >= o.left - 1 && t.right <= o.right + 1 && t.top >= o.top - 1 && t.bottom <= o.bottom + 1) continue; }
    if (srOnly(el) || !shownStyle(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const c = clipRect(el);
    if (c.right - c.left < 2 || c.bottom - c.top < 2) continue;
    // Hit test: at least one of five points inside the visible part must reach this element (or something inside it).
    const xs = [c.left + 2, (c.left + c.right) / 2, c.right - 2], ys = [c.top + 2, (c.top + c.bottom) / 2, c.bottom - 2];
    const points = [[xs[1], ys[1]], [xs[0], ys[0]], [xs[2], ys[0]], [xs[0], ys[2]], [xs[2], ys[2]]];
    const hit = points.some(([x, y]) => { const top = document.elementFromPoint(x, y); return top && (top === el || el.contains(top) || (el.tagName === 'LABEL' && el.control === top)); });
    if (!hit) continue;
    const layer = el.closest(LAYER);
    // Inline text that wraps has one box per line; its bounding box (the union) would overlap whatever sits beside it.
    const lines = getComputedStyle(el).display === 'inline' ? [...el.getClientRects()].map((line) => ({ left: Math.max(line.left, c.left), right: Math.min(line.right, c.right), top: Math.max(line.top, c.top), bottom: Math.min(line.bottom, c.bottom) })) : [c];
    // Padding kept free for something beside the text (a field's Show button, a title's Close button) is not covered text.
    if (!isControl || el.matches('input,textarea')) { const s = getComputedStyle(el), pl = parseFloat(s.paddingLeft) || 0, pr = parseFloat(s.paddingRight) || 0; if (getComputedStyle(el).display !== 'inline') lines[0] = { ...lines[0], left: Math.max(c.left, r.left + pl), right: Math.min(c.right, r.right - pr) }; }
    candidates.push({ el, r, c, lines, layer, control: isControl });
  }
  const findings = [];
  // ---- overlap ----
  const seen = new Set();
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      if (a.layer !== b.layer) continue;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.el.tagName === 'LABEL' && a.el.control === b.el || b.el.tagName === 'LABEL' && b.el.control === a.el) continue;
      let w = 0, h = 0;
      for (const p of a.lines) for (const q of b.lines) {
        const x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
        if (x > 2 && y > 2 && x * y > w * h) { w = x; h = y; }
      }
      if (w <= 2 || h <= 2) continue;
      const key = cssPath(a.el) + ' | ' + cssPath(b.el);
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ kind: 'overlap', a: cssPath(a.el), aText: text(a.el), b: cssPath(b.el), bText: text(b.el), area: Math.round(w) + 'x' + Math.round(h) });
    }
  }
  // ---- text overflow without ellipsis ----
  for (const { el } of candidates) {
    if (el.matches('input,textarea,select,pre,code') || el.closest('pre,code,[contenteditable=true]')) continue;
    // Only text can overflow as text: a switch's enlarged invisible hit area (an absolute ::after) is not text.
    if (!(el.innerText || '').trim()) continue;
    const s = getComputedStyle(el);
    if (s.display === 'inline' || s.display === 'contents') continue;
    if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth === 0) continue;
    if (s.overflowX === 'auto' || s.overflowX === 'scroll') continue;
    if (s.textOverflow === 'ellipsis') continue;
    // Overflow caused by an inner element that itself truncates or scrolls is not text overflow of this element.
    const inner = [...el.querySelectorAll('*')].some((child) => { const cs = getComputedStyle(child); return cs.textOverflow === 'ellipsis' || cs.overflowX === 'auto' || cs.overflowX === 'scroll'; });
    if (inner) continue;
    findings.push({ kind: 'text-overflow', a: cssPath(el), aText: text(el), detail: 'scrollWidth ' + el.scrollWidth + ' > clientWidth ' + el.clientWidth + (s.overflowX === 'visible' ? ' (spills out)' : ' (cut off, no ellipsis)') });
  }
  // ---- text (or an icon's colour) the same colour as what is behind it ----
  // Colours as sRGB through a 1-pixel canvas, which also resolves oklch(), lab() and color-mix(). Backgrounds are
  // composited up the ancestor chain; below 1.5:1 the text or icon is effectively invisible (black on black).
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (css) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const behind = (el) => {
    const stack = [];
    for (let a = el; a; a = a.parentElement) { const c = rgba(getComputedStyle(a).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] >= 0.99) break; } }
    let colour = !stack.length || stack[stack.length - 1][3] < 0.99 ? (document.documentElement.classList.contains('dark') ? [10, 10, 10] : [255, 255, 255]) : [0, 0, 0];
    for (const c of stack.reverse()) colour = colour.map((v, i) => v * (1 - c[3]) + c[i] * c[3]);
    return colour;
  };
  for (const { el } of candidates) {
    if (el.matches(':disabled,[aria-disabled=true]') || el.closest('[data-disabled],:disabled')) continue;
    if (el.matches('input[type=checkbox],input[type=radio],input[type=range]')) continue; // they draw no text of their own
    const s = getComputedStyle(el);
    if (Number(s.opacity) < 0.3) continue;
    const hasText = (el.innerText || el.value || '').trim();
    const hasIcon = !hasText && el.querySelector('svg');
    if (!hasText && !hasIcon) continue;
    const bg = behind(el);
    const fgRaw = rgba(hasIcon ? getComputedStyle(el.querySelector('svg')).color : s.color);
    const fg = fgRaw[3] < 1 ? bg.map((v, i) => v * (1 - fgRaw[3]) + fgRaw[i] * fgRaw[3]) : fgRaw;
    const [x, y] = [lum(fg), lum(bg)].sort((m, n) => n - m);
    const ratio = (x + 0.05) / (y + 0.05);
    if (ratio < 1.5) findings.push({ kind: 'invisible-text', a: cssPath(el), aText: text(el), detail: (hasIcon ? 'icon' : 'text') + ' contrast ' + ratio.toFixed(2) + ':1 (fg rgb(' + fg.map(Math.round) + ') on rgb(' + bg.map(Math.round) + '))' });
  }
  // ---- cut off by a container that hides overflow without scrolling ----
  for (const { el, r, control } of candidates) {
    if (!control && !ownText(el)) continue;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.position === 'fixed') break;
      const hidesX = s.overflowX === 'hidden' || s.overflowX === 'clip';
      const scrollsY = s.overflowY === 'auto' || s.overflowY === 'scroll';
      const hidesY = (s.overflowY === 'hidden' || s.overflowY === 'clip');
      if (!hidesX && !hidesY) { if (s.overflowX === 'auto' || s.overflowX === 'scroll' || scrollsY) break; continue; }
      // A scroll position (scrollLeft/Top) means the hidden part is reachable by scrolling, not lost.
      if (a.scrollLeft || a.scrollTop) break;
      const ar = a.getBoundingClientRect();
      const cutX = hidesX ? Math.max(ar.left - r.left, r.right - ar.right) : 0;
      const cutY = hidesY ? Math.max(ar.top - r.top, r.bottom - ar.bottom) : 0;
      // Fully hidden (a collapsed panel, an off-screen slide) is not a partial cut.
      const inside = Math.min(r.right, ar.right) - Math.max(r.left, ar.left) > 2 && Math.min(r.bottom, ar.bottom) - Math.max(r.top, ar.top) > 2;
      if (inside && (cutX > 2 || cutY > 2)) findings.push({ kind: 'clipped', a: cssPath(el), aText: text(el), b: cssPath(a), detail: 'cut off by ' + Math.round(Math.max(cutX, cutY)) + ' px' });
      break;
    }
  }
  // ---- descenders cut off: one clipped line in a line box shorter than the letters (g, j, p, y) ----
  for (const { el } of candidates) {
    for (const inner of [el, ...el.querySelectorAll('*')]) {
      if (!ownText(inner) || inner.closest(EXCLUDE)) continue;
      const s = getComputedStyle(inner);
      if (s.overflowY !== 'hidden' && s.overflowY !== 'clip') continue;
      const ratio = parseFloat(s.lineHeight) / parseFloat(s.fontSize);
      if (ratio < 1.15 && inner.clientHeight < parseFloat(s.fontSize) * 1.15) findings.push({ kind: 'clipped-descenders', a: cssPath(inner), aText: text(inner), detail: 'line height ' + ratio.toFixed(2) + ' with hidden overflow' });
    }
  }
  // ---- escape from a bordered container ----
  const bordered = new Map();
  const hasBorder = (el) => {
    if (bordered.has(el)) return bordered.get(el);
    const s = getComputedStyle(el);
    const visibleSide = (width, style, color) => parseFloat(width) > 0 && style !== 'none' && style !== 'hidden' && !/rgba\\([^)]*,\\s*0\\)$|transparent/.test(color);
    const value = (visibleSide(s.borderTopWidth, s.borderTopStyle, s.borderTopColor) && visibleSide(s.borderBottomWidth, s.borderBottomStyle, s.borderBottomColor))
      || (visibleSide(s.borderLeftWidth, s.borderLeftStyle, s.borderLeftColor) && visibleSide(s.borderRightWidth, s.borderRightStyle, s.borderRightColor));
    bordered.set(el, value);
    return value;
  };
  for (const { el, c } of candidates) {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (a.matches(LAYER)) break;
      if (!hasBorder(a)) continue;
      const ar = a.getBoundingClientRect();
      if (ar.width >= vw - 2 && ar.height >= vh - 2) break;
      // A list that scrolls inside its border cuts the row at its edge; scrolling shows the rest.
      const scrolls = (value) => value === 'auto' || value === 'scroll';
      const style = getComputedStyle(a);
      const dx = scrolls(style.overflowX) && a.scrollWidth > a.clientWidth ? 0 : Math.max(ar.left - c.left, c.right - ar.right);
      const dy = scrolls(style.overflowY) && a.scrollHeight > a.clientHeight ? 0 : Math.max(ar.top - c.top, c.bottom - ar.bottom);
      if (dx > 1 || dy > 1) findings.push({ kind: 'border-escape', a: cssPath(el), aText: text(el), b: cssPath(a), detail: 'sticks out ' + Math.round(Math.max(dx, dy)) + ' px' });
      break;
    }
  }
  return { findings, candidates: candidates.length };
})()`;
