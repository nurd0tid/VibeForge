import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { FileAccessError, insideProject, projectRoot } from '@/lib/workspace-file-access';
import { writeWorkspaceAsset } from '@/lib/workspace-asset-write';

const imageTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff',
};

/** Serve an image from an attached project for the editor's image preview, never as UTF-8 source text. */
export async function GET(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const { searchParams } = request.nextUrl;
    const target = searchParams.get('path');
    if (!target) return NextResponse.json({ error: 'Path parameter is required.' }, { status: 400 });
    const mediaType = imageTypes[path.extname(target).toLowerCase()];
    if (!mediaType) return NextResponse.json({ error: 'This file type does not have an image preview.' }, { status: 415 });
    const resolved = await insideProject(await projectRoot(searchParams.get('root')), target);
    const stats = await fs.stat(resolved).catch(() => null);
    if (!stats?.isFile()) return NextResponse.json({ error: 'Image file not found.' }, { status: 404 });
    const bytes = await fs.readFile(resolved);
    return new NextResponse(bytes, { headers: {
      'Content-Type': mediaType,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': 'inline',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    if (error instanceof FileAccessError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not open image.' }, { status: 500 });
  }
}

/** Save an original binary asset without routing it through a text encoding or editor buffer. */
export async function PUT(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const root = await projectRoot(request.nextUrl.searchParams.get('root'));
    const target = request.nextUrl.searchParams.get('path');
    if (!target) return NextResponse.json({ error: 'Path parameter is required.' }, { status: 400 });
    const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.toLowerCase() ?? '';
    if (!/^image\/(?:png|jpeg|gif|webp|avif|svg\+xml|bmp|tiff)$/.test(mediaType)) {
      return NextResponse.json({ error: 'Only image assets can be written with this endpoint.' }, { status: 415 });
    }
    const saved = await writeWorkspaceAsset(root, target, Buffer.from(await request.arrayBuffer()));
    return NextResponse.json({ success: true, ...saved });
  } catch (error) {
    if (error instanceof FileAccessError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message === 'A different file already uses this asset path.') return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof Error && error.message === 'The image asset is empty.') return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save image asset.' }, { status: 500 });
  }
}
