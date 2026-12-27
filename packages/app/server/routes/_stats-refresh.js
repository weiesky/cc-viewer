// Both stats endpoints request the same scan. Join waiters on the actual
// worker, not on the server's mutable reference to its successor.
const pending = new WeakMap();
let nextScanId = 0;

function respond(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function requestStatsRefresh(res, deps, logDir) {
  try {
    if (!deps.statsWorker) deps.startStatsWorker();
  } catch (err) {
    return respond(res, 500, { error: err.message });
  }
  const worker = deps.statsWorker;
  if (!worker) return respond(res, 500, { error: 'Stats worker not available' });
  const existing = pending.get(worker);
  if (existing) {
    existing.push(res);
    return;
  }
  const waiters = [res];
  const scanId = ++nextScanId;
  pending.set(worker, waiters);
  function finish(status, body) {
    pending.delete(worker);
    clearTimeout(timeout);
    worker.removeListener('message', onMessage);
    worker.removeListener('exit', onExit);
    for (const waiter of waiters) respond(waiter, status, body);
  }
  function onMessage(msg) {
    if (msg.type !== 'scan-all-done' || (msg.scanId != null && msg.scanId !== scanId)) return;
    if (msg.failed) finish(500, { error: 'Stats refresh failed' });
    else finish(200, { ok: true });
  }
  function onExit() {
    finish(500, { error: 'Stats worker exited' });
  }
  const timeout = setTimeout(() => finish(504, { error: 'Stats refresh timed out' }), 30000);
  timeout.unref?.();
  worker.on('message', onMessage);
  worker.once('exit', onExit);
  try {
    worker.postMessage({ type: 'scan-all', logDir, scanId });
  } catch (err) {
    finish(500, { error: err.message });
  }
}
