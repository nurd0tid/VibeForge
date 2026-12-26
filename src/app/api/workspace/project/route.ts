import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';

/** Create an agent-requested project under Downloads or Documents, without allowing an arbitrary disk path. */
export async function POST(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json().catch(() => ({})) as { name?: unknown; base?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(name) || name === '.' || name === '..') {
      return NextResponse.json({ error: 'Project name must be a simple folder name.' }, { status: 400 });
    }
    const home = os.homedir();
    const candidates = [path.join(home, 'Downloads'), path.join(home, 'Documents')];
    const existingBases = (await Promise.all(candidates.map(async (candidate) => {
      const stat = await fs.stat(candidate).catch(() => null);
      return stat?.isDirectory() ? candidate : null;
    }))).filter((candidate): candidate is string => Boolean(candidate));
    if (!existingBases.length) {
      return NextResponse.json({ error: 'Downloads or Documents must exist before creating a project.' }, { status: 403 });
    }
    const requestedBase = typeof body.base === 'string' && path.isAbsolute(body.base) ? path.resolve(body.base) : undefined;
    const realBases = await Promise.all(existingBases.map((candidate) => fs.realpath(candidate)));
    const realBase = requestedBase ? await fs.realpath(requestedBase) : realBases[0];
    const allowed = realBases.some((candidate) => {
      const relative = path.relative(candidate, realBase);
      return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
    });
    if (!allowed) {
      return NextResponse.json({ error: 'Choose a folder inside Downloads or Documents as the project base.' }, { status: 403 });
    }
    const target = path.join(realBase, name);
    await fs.mkdir(target, { recursive: false });
    return NextResponse.json({ success: true, path: target, name });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return NextResponse.json({ error: 'A project with that name already exists.' }, { status: 409 });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Project folder could not be created.' }, { status: 500 });
  }
}
