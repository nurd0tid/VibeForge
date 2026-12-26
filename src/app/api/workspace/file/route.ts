import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { FileAccessError, insideProject, projectRoot } from '@/lib/workspace-file-access';
import { decodeWorkspaceFile } from '@/lib/workspace-file-content';

// Every method acts only inside the open project folder (`root`) and only for the app's own window.
const refused = (error: unknown) =>
  error instanceof FileAccessError ? NextResponse.json({ error: error.message }, { status: error.status }) : null;

export async function GET(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const { searchParams } = request.nextUrl;
    const targetPath = searchParams.get('path');

    if (!targetPath) {
      return NextResponse.json({ error: 'Path parameter is required' }, { status: 400 });
    }

    const resolvedPath = await insideProject(await projectRoot(searchParams.get('root')), targetPath);

    try {
      const stats = await fs.stat(resolvedPath);
      if (!stats.isFile()) {
        return NextResponse.json({ error: 'Path is not a file' }, { status: 400 });
      }
    } catch {
      return NextResponse.json({ error: 'File not found or inaccessible' }, { status: 404 });
    }

    const bytes = await fs.readFile(resolvedPath);
    // Avoid sending binary formats through UTF-8 decoding, which turns images,
    // archives and imported design files into unreadable replacement characters.
    const { content, isBinary, size } = decodeWorkspaceFile(bytes);

    return NextResponse.json({
      content,
      isBinary,
      ...(isBinary ? { size } : {}),
      path: path.resolve(targetPath),
    });
  } catch (error) {
    const denied = refused(error);
    if (denied) return denied;
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Saves without a moment where the file is empty or half written (a watcher, language server or a second read sees
 * the old or the new content, never a truncated file): write a sibling temporary file, then rename it over the target.
 * The file keeps its permissions. Symbolic links and other special files are written through in place.
 */
async function saveAtomically(target: string, content: string) {
  const stat = await fs.lstat(target).catch(() => null);
  if (stat && !stat.isFile()) { await fs.writeFile(target, content, 'utf8'); return; }
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.vf-${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.tmp`);
  try {
    await fs.writeFile(temporary, content, { encoding: 'utf8', mode: stat ? stat.mode & 0o7777 : 0o666 });
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function PUT(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json();
    const { path: targetPath, content, createOnly, root } = body;

    if (!targetPath) {
      return NextResponse.json({ error: 'Path is required' }, { status: 400 });
    }

    if (content === undefined || content === null) {
      return NextResponse.json({ error: 'Content is required' }, { status: 400 });
    }

    const resolvedPath = await insideProject(await projectRoot(root), targetPath);

    // Ensure the parent directory exists
    const parentDir = path.dirname(resolvedPath);
    await fs.mkdir(parentDir, { recursive: true });

    // createOnly: New File and New Folder must never replace something that already exists.
    try {
      if (createOnly) await fs.writeFile(resolvedPath, content, { encoding: 'utf8', flag: 'wx' });
      else await saveAtomically(resolvedPath, String(content));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return NextResponse.json({ error: `${path.basename(createOnly === 'folder' ? parentDir : resolvedPath)} already exists.` }, { status: 409 });
      }
      throw error;
    }

    return NextResponse.json({
      success: true,
      path: path.resolve(targetPath),
    });
  } catch (error) {
    const denied = refused(error);
    if (denied) return denied;
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const { searchParams } = request.nextUrl;
    const targetPath = searchParams.get('path');

    if (!targetPath) {
      return NextResponse.json({ error: 'Path parameter is required' }, { status: 400 });
    }

    // The project folder itself is never a target: insideProject only accepts paths strictly inside it.
    const resolvedPath = await insideProject(await projectRoot(searchParams.get('root')), targetPath);
    await fs.rm(resolvedPath, { recursive: true, force: true });

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = refused(error);
    if (denied) return denied;
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json();
    const { action, source, destination, root } = body;

    if (action === 'edit-content') {
      const { path: targetPath, expectedContent, content } = body;
      if (typeof targetPath !== 'string' || typeof expectedContent !== 'string' || typeof content !== 'string') {
        return NextResponse.json({ error: 'Path, expectedContent, and content are required for a text edit.' }, { status: 400 });
      }
      const resolvedPath = await insideProject(await projectRoot(root), targetPath);
      const bytes = await fs.readFile(resolvedPath).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      });
      if (!bytes) return NextResponse.json({ error: 'The file was removed before the edit could be saved.' }, { status: 409 });
      const current = decodeWorkspaceFile(bytes);
      if (current.isBinary) return NextResponse.json({ error: 'Binary files cannot be edited as source text.' }, { status: 400 });
      if (current.content !== expectedContent) {
        return NextResponse.json({ error: 'The file changed after it was read. Read the latest version and retry the focused edit.' }, { status: 409 });
      }
      await saveAtomically(resolvedPath, content);
      return NextResponse.json({ success: true, path: path.resolve(targetPath) });
    }

    if (!source || !destination) {
      return NextResponse.json({ error: 'Source and destination paths are required' }, { status: 400 });
    }

    const base = await projectRoot(root);
    const resolvedSource = await insideProject(base, source);
    const resolvedDest = await insideProject(base, destination);
    const parentDir = path.dirname(resolvedDest);
    await fs.mkdir(parentDir, { recursive: true });

    if (action === 'rename' || action === 'move') {
      await fs.rename(resolvedSource, resolvedDest);
    } else if (action === 'copy') {
      const stat = await fs.stat(resolvedSource);
      if (stat.isDirectory()) {
        await fs.cp(resolvedSource, resolvedDest, { recursive: true });
      } else {
        await fs.copyFile(resolvedSource, resolvedDest);
      }
    } else {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = refused(error);
    if (denied) return denied;
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
