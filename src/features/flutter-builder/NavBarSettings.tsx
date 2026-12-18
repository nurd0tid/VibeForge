'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { icons, navBarPages, type BuilderDocument, type BuilderOperation, type Page } from '@/lib/flutter-builder/model';
import { Select } from './Select';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const iconLabel = (icon: string) => icon.replace(/_/g, ' ');

/**
 * Page settings > Navigation bar: Show on Nav Bar with the tab label and icon, and the app's bar style.
 * Tab pages share one shell in the generated app, so switching tabs keeps each tab's state and is not a route push.
 */
export function NavBarSettings({ document, page, busy, apply }: {
  document: BuilderDocument; page: Page; busy: boolean; apply: (operations: BuilderOperation[]) => void;
}) {
  const item = page.navBar;
  const [label, setLabel] = useState(item?.label ?? page.name.slice(0, 40));
  const [icon, setIcon] = useState(item?.icon ?? 'home');
  const tabs = navBarPages(document);
  const style = document.navBarStyle ?? 'material';
  const takesParams = Boolean(page.params?.length);
  const changed = Boolean(item) && (label.trim() !== item!.label || icon !== item!.icon);
  return (
    <section aria-label="Navigation bar" className="space-y-2 border-b border-border/70 p-3">
      <p className="text-[13px] font-semibold">Navigation bar</p>
      <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        Show on navigation bar
        <input type="checkbox" aria-label="Show on navigation bar" className="size-4 accent-primary" checked={Boolean(item)} disabled={busy || takesParams || (!item && !label.trim())}
          onChange={(event) => apply([{ type: 'setNavBarItem', pageId: page.id, item: event.target.checked ? { label: label.trim(), icon } : null }])} />
      </label>
      {takesParams && <p className="text-xs text-muted-foreground">Pages with parameters cannot be tabs: a tab is built once, with nothing to pass.</p>}
      {!takesParams && (
        <>
          <label className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-2 text-xs text-muted-foreground">Tab label
            <input aria-label="Tab label" className={inputStyle} value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} />
          </label>
          <label className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-2 text-xs text-muted-foreground">Tab icon
            <Select aria-label="Tab icon" className={inputStyle} value={icon} onChange={(event) => setIcon(event.target.value)}>
              {icons.map((name) => <option key={name} value={name}>{iconLabel(name)}</option>)}
            </Select>
          </label>
          {item && (
            <Button type="button" size="xs" variant="outline" disabled={busy || !changed || !label.trim()}
              onClick={() => apply([{ type: 'setNavBarItem', pageId: page.id, item: { label: label.trim(), icon } }])}>Save tab</Button>
          )}
        </>
      )}
      <label className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-2 text-xs text-muted-foreground">Bar style
        <Select aria-label="Navigation bar style" className={inputStyle} value={style} disabled={busy}
          onChange={(event) => apply([{ type: 'setNavBarStyle', style: event.target.value as 'material' | 'custom' }])}>
          <option value="material">Material navigation bar</option>
          <option value="custom">Drawn by each tab page</option>
        </Select>
      </label>
      <p className="text-xs text-muted-foreground" role="status">
        {tabs.length >= 2
          ? `Tabs: ${tabs.map((tab) => tab.navBar!.label).join(', ')}. Navigating to a tab switches to it and keeps each tab's state.`
          : tabs.length === 1
            ? 'One tab so far. Show at least one more page to generate the navigation bar.'
            : 'No tabs. Pages navigate with routes.'}
      </p>
    </section>
  );
}
