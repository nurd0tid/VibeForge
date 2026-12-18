const types = {
  Browser: 'Desktop',
  Tab: 'Renderer',
  GPU: 'GPU',
  Utility: 'Utility',
};

function cpuPercent(previous, sample) {
  const elapsed = sample.sampledAt - previous?.sampledAt;
  const work = sample.cpuSeconds - previous?.cpuSeconds;
  return elapsed >= 500 && elapsed <= 10_000 && Number.isFinite(work) && work >= 0
    ? 100_000 * work / elapsed : null;
}

function observeResources(getAppMetrics, getServer) {
  let previous = new Map();
  let lastSample;
  let inFlight;
  let nextId = 0;

  function sampleServer(child) {
    if (!child?.connected || !child.pid) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++nextId;
      const finish = (value) => {
        clearTimeout(timer);
        child.off('message', onMessage);
        resolve(value);
      };
      const onMessage = (message) => {
        if (message?.type === 'resources:sampled' && message.id === id) finish(message);
      };
      const timer = setTimeout(() => finish(null), 300);
      child.on('message', onMessage);
      child.send({ type: 'resources:sample', id }, (error) => { if (error) finish(null); });
    });
  }

  async function poll() {
    const sampledAt = performance.now();
    const child = getServer();
    const metrics = getAppMetrics().map((entry) => ({
      key: `${entry.pid}:${entry.creationTime}`,
      name: entry.type === 'Utility' && entry.name ? entry.name : types[entry.type] || entry.type,
      pid: entry.pid,
      sampledAt,
      cpuSeconds: entry.cpu?.cumulativeCPUUsage,
      workingSetKiB: entry.memory?.workingSetSize,
    }));
    const server = await sampleServer(child);
    if (child?.pid) {
      metrics.push({
        key: `server:${child.pid}`,
        name: 'Workspace server',
        pid: child.pid,
        sampledAt: server?.sampledAt,
        cpuSeconds: server?.cpuSeconds,
        workingSetKiB: server?.workingSetKiB,
      });
    }
    const snapshot = {
      sampledAt: Date.now(),
      serverAvailable: Boolean(server),
      processes: metrics.map((sample) => ({
        pid: sample.pid,
        name: sample.name,
        cpuPercent: cpuPercent(previous.get(sample.key), sample),
        workingSetKiB: Number.isFinite(sample.workingSetKiB) && sample.workingSetKiB > 0 ? sample.workingSetKiB : null,
      })),
    };
    previous = new Map(metrics.map((sample) => [sample.key, sample]));
    lastSample = snapshot;
    return snapshot;
  }

  return () => {
    if (lastSample && Date.now() - lastSample.sampledAt < 650) return Promise.resolve(lastSample);
    inFlight ??= poll().finally(() => { inFlight = undefined; });
    return inFlight;
  };
}

module.exports = { cpuPercent, observeResources };
