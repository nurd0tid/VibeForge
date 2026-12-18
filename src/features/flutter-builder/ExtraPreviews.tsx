// Canvas drawings of the widgets in extra-widgets.ts, with the same geometry as their generated Dart classes.
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { barcodeWidths, seriesValues, sliceColors, slicePalette, fittedRows, textLines } from '@/lib/flutter-builder/extra-widgets';
import type { PropValue } from '@/lib/flutter-builder/model';

type Props = Record<string, PropValue>;
type Css = (value: PropValue) => string | undefined;
type Drawing = { box: CSSProperties; content: ReactNode };

const ink = '#1d1b20';
const faint = 'rgba(29,27,32,.08)';

/** Bold, italic, struck, code and link text inside one Markdown line. */
function inline(text: string, link: string | undefined): ReactNode[] {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(/`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|\*([^*\s][^*]*?)\*|\b_([^_\s][^_]*?)_\b|\[([^\]]+)\]\([^)\s]+\)/g)) {
    if (match.index > from) parts.push(text.slice(from, match.index));
    const [, code, strong, strong2, struck, em, em2, label] = match;
    const key = match.index;
    parts.push(code !== undefined ? <code key={key} style={{ fontFamily: 'monospace', background: faint }}>{code}</code>
      : strong ?? strong2 ? <strong key={key}>{inline((strong ?? strong2)!, link)}</strong>
        : struck ? <s key={key}>{inline(struck, link)}</s>
          : label ? <span key={key} style={{ color: link ?? '#415f91', textDecoration: 'underline' }}>{inline(label, link)}</span>
            : <em key={key}>{inline((em ?? em2)!, link)}</em>);
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

function markdown(text: string, size: number, link: string | undefined): ReactNode {
  const scales = [2, 1.6, 1.35, 1.15, 1, 0.9];
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length) blocks.push(<div key={blocks.length}>{inline(paragraph.join(' '), link)}</div>); paragraph = []; };
  const lines = text.split('\n');
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const add = (node: ReactNode) => { flush(); blocks.push(<Fragment key={blocks.length}>{node}</Fragment>); };
    if (line.trimStart().startsWith('```')) {
      const code: string[] = [];
      while (++at < lines.length && !lines[at].trimStart().startsWith('```')) code.push(lines[at]);
      add(<div style={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', background: faint, borderRadius: 6, padding: 12 }}>{code.join('\n')}</div>);
    } else if (!line.trim()) flush();
    else if (heading) add(<div style={{ fontSize: size * scales[heading[1].length - 1], fontWeight: 700, lineHeight: 1.25 }}>{inline(heading[2], link)}</div>);
    else if (/^ {0,3}([-*_])( *\1){2,} *$/.test(line)) add(<div style={{ height: 1, margin: '7.5px 0', background: '#c4c6cf' }} />);
    else if (line.startsWith('>')) add(<div style={{ borderLeft: '3px solid #c4c6cf', paddingLeft: 12 }}>{inline(line.replace(/^> ?/, ''), link)}</div>);
    else if (item) add(<div style={{ display: 'flex', gap: 8, paddingLeft: Math.floor(item[1].length / 2) * 16 }}><span>{/\d/.test(item[2]) ? item[2] : '•'}</span><span style={{ flex: 1, minWidth: 0 }}>{inline(item[3], link)}</span></div>);
    else paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

function month(selected: string, mondayFirst: boolean, fill: string, text: string): ReactNode {
  const chosen = /^\d{4}-\d{2}-\d{2}$/.test(selected) ? selected : undefined;
  const now = new Date();
  const [year, at] = chosen ? [Number(chosen.slice(0, 4)), Number(chosen.slice(5, 7)) - 1] : [now.getFullYear(), now.getMonth()];
  const first = new Date(year, at, 1);
  const lead = (first.getDay() - (mondayFirst ? 1 : 0) + 7) % 7;
  const days = new Date(year, at + 1, 0).getDate();
  const names = mondayFirst ? 'MTWTFSS' : 'SMTWTFS';
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', fontWeight: 600 }}><span aria-hidden>‹</span>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}<span aria-hidden>›</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center' }}>
        {[...names].map((name, index) => <span key={`name${index}`} style={{ opacity: 0.6, fontSize: 12 }}>{name}</span>)}
        {Array.from({ length: lead }, (_, index) => <span key={`lead${index}`} />)}
        {Array.from({ length: days }, (_, index) => {
          const on = chosen !== undefined && Number(chosen.slice(8)) === index + 1;
          return <span key={index} style={{ height: 40, display: 'grid', placeItems: 'center' }}><span style={{ width: 36, height: 36, borderRadius: 18, display: 'grid', placeItems: 'center', background: on ? fill : undefined, color: on ? '#fff' : text }}>{index + 1}</span></span>;
        })}
      </div>
    </>
  );
}

/** The frame and content of an extra widget, or undefined for other types. */
export function extraPreview(type: string, p: Props, css: Css): Drawing | undefined {
  const text = (name: string) => String(p[name] ?? '');
  const size = (name: string) => Number(p[name]);
  const wide: CSSProperties = { alignSelf: 'stretch' };
  switch (type) {
    case 'BarChart': {
      const values = seriesValues(p.values) ?? [];
      const labels = textLines(p.labels);
      const top = Math.max(0, ...values);
      const low = Math.min(0, ...values);
      const span = top - low || 1;
      return {
        box: { ...(typeof p.width === 'number' ? { width: p.width, flex: '0 0 auto' } : wide), height: size('height'), display: 'flex', flexDirection: 'column', fontSize: 12, color: ink },
        content: (
          <>
            <div style={{ position: 'relative', flex: 1, minHeight: 0, marginTop: p.showValues ? 18 : 0 }}>
              {values.map((value, index) => (
                <div key={index} data-bar={value} style={{
                  position: 'absolute', left: `${((index + (1 - size('barShare')) / 2) / values.length) * 100}%`, width: `${(size('barShare') / values.length) * 100}%`,
                  top: `${((top - Math.max(0, value)) / span) * 100}%`, height: `${(Math.abs(value) / span) * 100}%`, background: css(p.barColor),
                  borderRadius: value >= 0 ? `${size('borderRadius')}px ${size('borderRadius')}px 0 0` : `0 0 ${size('borderRadius')}px ${size('borderRadius')}px`,
                }}>{p.showValues === true && <span style={{ position: 'absolute', top: -17, left: '-50%', right: '-50%', textAlign: 'center', whiteSpace: 'nowrap' }}>{text('valuePrefix')}{value.toFixed(size('decimals'))}</span>}</div>
              ))}
            </div>
            {labels.length > 0 && <div style={{ display: 'flex', paddingTop: 4 }}>{values.map((_, index) => <span key={index} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textAlign: 'center', whiteSpace: 'nowrap' }}>{labels[index] ?? ''}</span>)}</div>}
          </>
        ),
      };
    }
    case 'PieChart': {
      const values = seriesValues(p.values) ?? [];
      const own = sliceColors(p.colors) ?? [];
      const labels = textLines(p.labels);
      const sum = values.reduce((total, value) => total + Math.max(0, value), 0) || 1;
      const colorAt = (index: number) => css(own[index] ?? slicePalette[index % slicePalette.length]) ?? '';
      const ends = values.map((_, index) => values.slice(0, index + 1).reduce((total, value) => total + value, 0) / sum);
      const slices = values.map((_, index) => `${colorAt(index)} ${(ends[index - 1] ?? 0) * 360}deg ${ends[index] * 360}deg`);
      const hole = size('hole');
      const ring = hole > 0 ? `radial-gradient(circle closest-side, transparent ${hole * 100}%, #000 ${hole * 100}%)` : undefined;
      return {
        box: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 16px', color: ink, fontSize: 14, lineHeight: '20px' },
        content: (
          <>
            <div style={{ width: size('diameter'), height: size('diameter'), maxWidth: '100%', borderRadius: '50%', background: `conic-gradient(${slices.join(', ')})`, mask: ring, WebkitMask: ring }} />
            {p.showLegend !== false && (
              <div>
                {values.map((value, index) => {
                  const share = `${Math.round((Math.max(0, value) / sum) * 100)}%`;
                  return <div key={index} style={{ display: 'flex', alignItems: 'center', padding: '2px 0' }}><span style={{ width: 10, height: 10, marginRight: 8, borderRadius: 5, background: colorAt(index) }} />{index < labels.length ? `${labels[index]} · ${share}` : share}</div>;
                })}
              </div>
            )}
          </>
        ),
      };
    }
    case 'Barcode': {
      const widths = barcodeWidths(text('data'));
      const total = widths?.reduce((sum, width) => sum + width, 0) ?? 0;
      const starts = widths?.map((_, index) => widths.slice(0, index).reduce((sum, width) => sum + width, 10)) ?? [];
      return {
        box: { width: size('width'), maxWidth: '100%', height: size('height'), display: 'flex', flexDirection: 'column', background: css(p.backgroundColor), color: css(p.color), fontSize: 12 },
        content: (
          <>
            <svg width="100%" viewBox={`0 0 ${total + 20} 10`} preserveAspectRatio="none" style={{ flex: 1, minHeight: 0 }} shapeRendering="crispEdges">
              {widths?.map((width, index) => index % 2 === 0 && <rect key={index} x={starts[index]} width={width} height={10} fill="currentColor" />)}
            </svg>
            {p.showText !== false && <span style={{ textAlign: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }}>{text('data')}</span>}
          </>
        ),
      };
    }
    case 'Markdown':
      return { box: { ...wide, display: 'flex', flexDirection: 'column', gap: 8, fontSize: size('fontSize'), lineHeight: 1.45, color: css(p.color) ?? ink, overflowWrap: 'anywhere' }, content: markdown(text('data'), size('fontSize'), css(p.linkColor)) };
    case 'DataTable': {
      const cell: CSSProperties = { padding: `0 ${size('columnSpacing') / 2}px`, whiteSpace: 'nowrap', textAlign: 'left' };
      return {
        box: { ...wide, overflowX: 'auto', color: ink, fontSize: size('fontSize') },
        content: (
          <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
            <thead><tr style={{ height: size('rowHeight'), background: css(p.headingColor), borderBottom: '1px solid #c4c6cf' }}>{textLines(p.columns).map((column, index) => <th key={index} style={{ ...cell, fontWeight: 600 }}>{column}</th>)}</tr></thead>
            <tbody>{fittedRows(p.rows, p.columns).map((row, at) => (
              <tr key={at} style={{ height: size('rowHeight'), borderBottom: '1px solid #c4c6cf', background: at % 2 ? css(p.stripeColor) : undefined }}>{row.map((entry, index) => <td key={index} style={cell}>{entry}</td>)}</tr>
            ))}</tbody>
          </table>
        ),
      };
    }
    case 'Calendar':
      return { box: { ...wide, color: css(p.textColor) ?? ink, fontSize: 14 }, content: month(text('initialValue'), p.mondayFirst !== false, css(p.selectedColor) ?? '#415f91', css(p.textColor) ?? ink) };
    case 'PinCode': {
      const code = text('initialValue');
      const round = p.shape === 'circle' ? '50%' : p.shape === 'box' ? 8 : 0;
      const line = `1px solid ${css(p.borderColor) ?? '#73777f'}`;
      return {
        box: { ...wide, display: 'flex', justifyContent: 'center', gap: size('spacing'), fontSize: size('fontSize'), fontWeight: 600, color: ink },
        content: Array.from({ length: size('length') }, (_, index) => (
          <span key={index} style={{ flex: '0 1 auto', width: size('size'), aspectRatio: '1', display: 'grid', placeItems: 'center', borderRadius: round, ...(p.shape === 'underline' ? { borderBottom: line } : { border: line }) }}>
            {code[index] ? (p.obscure ? '•' : code[index]) : ''}
          </span>
        )),
      };
    }
    case 'Signature':
      return {
        box: { ...wide, height: size('height'), position: 'relative', background: css(p.backgroundColor), border: `1px solid ${css(p.borderColor)}`, borderRadius: size('borderRadius'), fontSize: 14 },
        content: (
          <>
            <svg viewBox="0 0 200 60" aria-hidden style={{ position: 'absolute', inset: 0, margin: 'auto', width: '50%', height: '50%', opacity: 0.25 }}>
              <path d="M8 44C28 4 40 4 36 30s-8 22 6 2 16-18 16-2 10 8 18-4 14-12 12 2 12 8 22-4 18-10 16 2 20 10 58-6" fill="none" stroke={css(p.penColor)} strokeWidth={size('penWidth')} strokeLinecap="round" />
            </svg>
            {text('clearLabel') && <span style={{ position: 'absolute', right: 12, top: 10, color: '#415f91', fontWeight: 500 }}>{text('clearLabel')}</span>}
          </>
        ),
      };
    default: return undefined;
  }
}
