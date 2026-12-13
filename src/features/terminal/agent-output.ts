'use client';

type Channel = { buffer: string; listeners: Set<(value: string) => void> };
const outputs = new Map<string, Channel>();

function getChannel(project: string) {
  const existing = outputs.get(project);
  if (existing) return existing;
  if (outputs.size >= 16) {
    const unused = [...outputs].find(([, channel]) => !channel.listeners.size);
    if (unused) outputs.delete(unused[0]);
  }
  const channel: Channel = { buffer: '', listeners: new Set() };
  outputs.set(project, channel);
  return channel;
}

export function writeAgentTerminal(project: string, value: string) {
  const channel = getChannel(project);
  channel.buffer = (channel.buffer + value).slice(-262144);
  for (const listener of channel.listeners) listener(value);
}

export function subscribeAgentTerminal(project: string, listener: (value: string) => void) {
  const channel = getChannel(project);
  listener(channel.buffer);
  channel.listeners.add(listener);
  return () => { channel.listeners.delete(listener); };
}
