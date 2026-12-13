import { NextRequest, NextResponse } from 'next/server';
import prettier from 'prettier';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { path?: string; content?: string };
    if (typeof body.path !== 'string' || typeof body.content !== 'string') {
      return NextResponse.json({ error: 'A file path and its contents are required.' }, { status: 400 });
    }
    const config = await prettier.resolveConfig(body.path).catch(() => null);
    const content = await prettier.format(body.content, { ...(config ?? {}), filepath: body.path });
    return NextResponse.json({ content });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Prettier could not format this file.';
    return NextResponse.json({ error: message.split('\n')[0] }, { status: 400 });
  }
}
