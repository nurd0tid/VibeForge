import { NextResponse } from 'next/server';
import { materialIconMap } from '@/lib/material-icons';

export async function GET() {
  return NextResponse.json(materialIconMap(), {
    headers: { 'Cache-Control': 'public, max-age=86400' },
  });
}
