// Talks to a running debug Flutter app through its VM service: finds text, sends real pointer events through the app's own
// hit testing, and takes the pixels its engine draws. Used by native tests, where no browser or accessibility driver exists.
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

export async function connectVm(vmServiceUri) {
  const address = vmServiceUri.replace(/^http/, 'ws').replace(/\/?$/, '').replace(/(\/ws)?$/, '/ws');
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('The VM service does not answer.')); });
  const pending = new Map();
  let next = 1;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(`${message.error.message} ${JSON.stringify(message.error.data ?? '')}`.slice(0, 600)));
    else waiter.resolve(message.result);
  };
  // An app that ends must fail what waits for it, not leave the test hanging.
  socket.onclose = () => { for (const { reject } of pending.values()) reject(new Error('The app closed its VM service.')); pending.clear(); };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = String(next++);
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
  /** The Flutter isolate; a hot restart replaces it. */
  const isolate = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { isolates } = await call('getVM');
      for (const { id } of isolates) {
        const info = await call('getIsolate', { isolateId: id }).catch(() => null);
        if (info?.extensionRPCs?.some((name) => name.startsWith('ext.flutter.'))) return info;
      }
      await delay(100);
    }
    throw new Error('No Flutter isolate.');
  };
  /** A Dart expression in the scope of a library, as text. */
  const evaluate = async (library, expression) => {
    const { id: isolateId, libraries } = await isolate();
    const target = libraries.find((entry) => entry.uri === library);
    if (!target) throw new Error(`${library} is not loaded.`);
    const value = await call('evaluate', { isolateId, targetId: target.id, expression });
    if (value.type === '@Error') throw new Error(value.message);
    if (!value.valueAsStringIsTruncated) return value.valueAsString;
    return (await call('getObject', { isolateId, objectId: value.id, count: value.length })).valueAsString;
  };
  const binding = 'package:flutter/src/widgets/binding.dart';
  const gestures = 'package:flutter/src/gestures/binding.dart';
  /** A read that can land in the middle of a build is tried again. */
  const settled = async (read) => {
    for (let attempt = 0; ; attempt++) {
      try { return await read(); } catch (error) { if (attempt === 10) throw error; }
      await delay(100);
    }
  };
  /** The data of every Text in the app. */
  const texts = async () => [...(await settled(() => evaluate(binding, 'WidgetsBinding.instance.rootElement!.toStringDeep()'))).matchAll(/[├└ │]Text(?:-\[.*?\])?\("((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]);
  const waitForText = async (wanted, timeout = 15000) => {
    let seen = [];
    for (const end = Date.now() + timeout; Date.now() < end; await delay(150)) {
      seen = await texts().catch((error) => [error.message]);
      if (seen.includes(wanted)) return;
    }
    throw new Error(`The app does not show "${wanted}". It shows ${JSON.stringify(seen)}.`);
  };
  /** Press and release at a point in the app's window, in logical pixels. */
  const tapAt = async (x, y) => {
    const pointer = next;
    // An expression can run in the middle of a frame, where the app accepts no events: a timer puts them between frames.
    const event = (type) => `GestureBinding.instance.handlePointerEvent(Pointer${type}Event(pointer: ${pointer}, position: Offset(${x}, ${y})));`;
    await evaluate(gestures, `(() { Timer.run(() { ${event('Down')} ${event('Up')} }); return 'sent'; })()`);
    await delay(100);
    // The system stops frames for a window other windows cover; this draws one, so the app shows what the event changed.
    await evaluate(binding, "(() { Timer.run(() => WidgetsBinding.instance.scheduleWarmUpFrame()); return 'drawn'; })()");
  };
  /** The centre of the first widget whose description contains `text`, from its render box. */
  const centerOf = async (text) => {
    const found = await settled(() => evaluate(binding, `(() { String at = ''; void visit(Element element) { if (at.isEmpty && element.widget.toString().contains(${JSON.stringify(text).replaceAll('$', '\\$')})) { final dynamic box = element.renderObject; final p = box.localToGlobal(Offset(box.size.width / 2, box.size.height / 2)); at = '\${p.dx},\${p.dy}'; } element.visitChildren(visit); } WidgetsBinding.instance.rootElement!.visitChildren(visit); return at; })()`));
    if (!found) throw new Error(`No widget with ${text}.`);
    return found.split(',').map(Number);
  };
  const screenshot = async (file) => {
    const { id: isolateId } = await isolate();
    const root = await call('ext.flutter.inspector.getRootWidget', { isolateId, objectGroup: 'shot' });
    const shot = await call('ext.flutter.inspector.screenshot', { isolateId, id: root.result.valueId, width: '1600', height: '1200', maxPixelRatio: '2.0' });
    if (!shot.result) throw new Error('The app returned no picture.');
    await fs.writeFile(file, Buffer.from(shot.result, 'base64'));
  };
  return { call, evaluate, texts, waitForText, tapAt, tap: async (text) => tapAt(...await centerOf(text)), screenshot, close: () => socket.close() };
}
