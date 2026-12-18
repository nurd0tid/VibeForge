import { NextResponse, type NextRequest } from 'next/server';
import { isSameAppRequest } from '@/lib/remote/local-request';

/**
 * Every API route reads or changes this computer's projects, credentials or tools, so none may answer another website
 * open in a browser. Routes with their own stricter check keep it.
 */
export function proxy(request: NextRequest) {
  if (isSameAppRequest(request.headers)) return NextResponse.next();
  return Response.json({ error: 'This address only answers the VibeForge app on this computer.' }, { status: 403 });
}

export const config = { matcher: '/api/:path*' };
