'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import type { MaterialIconMap } from '@/lib/material-icons';

let cached: MaterialIconMap | null = null;
let loading: Promise<MaterialIconMap> | null = null;

function loadMap() {
  loading ??= fetch('/api/icons/map').then(async (response) => {
    if (!response.ok) throw new Error('Icon map failed');
    cached = await response.json() as MaterialIconMap;
    return cached;
  });
  return loading;
}

export function useMaterialIcons() {
  const [map, setMap] = useState(cached);
  useEffect(() => {
    if (cached) return;
    let active = true;
    loadMap().then((next) => { if (active) setMap(next); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return map;
}

export function fileIconId(map: MaterialIconMap, name: string) {
  const lower = name.toLowerCase();
  if (map.fileNames[lower]) return map.fileNames[lower];
  if (lower.endsWith('.d.ts') && map.fileExtensions['d.ts']) return map.fileExtensions['d.ts'];
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  return map.fileExtensions[ext] || map.file;
}

export function folderIconId(map: MaterialIconMap, name: string, open: boolean) {
  const lower = name.toLowerCase();
  if (open) return map.folderNamesExpanded[lower] || map.folderExpanded;
  return map.folderNames[lower] || map.folder;
}

export function MaterialIcon({ id, className }: { id: string; className?: string }) {
  return (
    // The theme SVG already carries its own color. An image keeps that artwork intact.
    // next/image without optimization: the same-origin SVG is served as is (the optimizer does not take SVG).
    <Image src={`/api/icons/${id}.svg`} alt="" width={16} height={16} unoptimized draggable={false} className={className || 'size-4 shrink-0'} />
  );
}
