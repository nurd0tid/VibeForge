import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import { materialIconFile } from '@/lib/material-icons';

export async function GET(_request: Request, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  const icon = name.replace(/\.svg$/i, '');
  const file = materialIconFile(icon);
  if (!file) return new NextResponse(null, { status: 404 });
  const svg = await fs.readFile(file);
  return new NextResponse(svg, {
    headers: {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
