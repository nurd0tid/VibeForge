// Loaded only in the packaged Next process. The parent is the only transport.
if (process.send && process.channel) {
  process.on('message', (message) => {
    if (message?.type !== 'resources:sample' || !Number.isSafeInteger(message.id)) return;
    const cpu = process.cpuUsage();
    process.send({
      type: 'resources:sampled',
      id: message.id,
      sampledAt: performance.now(),
      cpuSeconds: (cpu.user + cpu.system) / 1_000_000,
      workingSetKiB: process.memoryUsage.rss() / 1024,
    }, () => {});
  });
  process.channel.unref();
}
