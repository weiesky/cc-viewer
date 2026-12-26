// Optional per-process lane for expensive cold reads. In-flight sharing ends
// before any bytes reach the transport, so retries never duplicate SSE frames.
import { Worker } from 'node:worker_threads';
import { channel } from 'node:diagnostics_channel';
import { reportSwallowed } from '../error-report.js';

const metrics = channel('ccv.cold');
const timeoutMs = 120_000;

export async function readInWorker(dir, options, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./cold-worker-entry.js', import.meta.url), {
    workerData: { ccvColdRead: true, dir, options }, execArgv: [],
  });
  let abort, timer;
  try {
    return await new Promise((resolve, reject) => {
      const frames = { convPayloads: [], respPayloads: [], mainAgentRing: [] };
      const decoder = new TextDecoder();
      let pending = '';
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => reject(new Error('Cold worker timeout')), timeoutMs).unref();
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error('Cold worker exited early: ' + code)));
      worker.on('message', msg => {
        if (signal.aborted) return;
        if (msg.kind === 'done') {
          const { mainAgentRing, ...native } = frames;
          if (msg.convPayloads.length) native.convPayloads = msg.convPayloads;
          if (msg.respPayloads.length) native.respPayloads = msg.respPayloads;
          for (const stage of msg.stages) metrics.publish({ ...stage, worker: true });
          resolve({ meta: msg.meta, native: { ...native, convSeqs: msg.convSeqs }, mainAgentRing });
          return;
        }
        pending += decoder.decode(msg.part, { stream: !msg.last });
        if (msg.last) {
          frames[msg.kind].push(pending);
          pending = '';
        }
        worker.postMessage(true);
      });
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    await worker.terminate();
  }
}

// Each subscriber owns its cancellation. Never fall back on cancellation or
// overload: that would create a second expensive read on the main loop.
export class ColdLane {
  constructor(run = readInWorker, capacity = 8) {
    this.jobs = new Map();
    this.running = false;
    this.run = run;
    this.capacity = capacity;
  }

  async request(dir, options, signal, fallback) {
    signal?.throwIfAborted();
    const key = JSON.stringify([dir, options]);
    let job = this.jobs.get(key);
    if (!job) {
      if (this.jobs.size >= this.capacity) {
        throw Object.assign(new Error('Cold queue full'), { code: 'CCV_COLD_BUSY' });
      }
      job = { dir, options, fallback, controller: new AbortController(), listeners: new Set() };
      this.jobs.set(key, job);
    }
    return new Promise((resolve, reject) => {
      const finish = (err, value) => {
        signal?.removeEventListener('abort', cancel);
        job.listeners.delete(finish);
        if (err) reject(err);
        else resolve(value);
      };
      const cancel = () => {
        finish(signal.reason);
        if (!job.listeners.size) {
          this.jobs.delete(key);
          job.controller.abort();
        }
      };
      job.listeners.add(finish);
      signal?.addEventListener('abort', cancel, { once: true });
      this.drain();
    });
  }

  async drain() {
    if (this.running) return;
    this.running = true;
    while (this.jobs.size) {
      const [key, job] = this.jobs.entries().next().value;
      const { signal } = job.controller;
      let value, error;
      try {
        metrics.publish({ queued: this.jobs.size - 1 });
        value = await this.run(job.dir, job.options, signal);
      } catch (err) {
        if (!job.fallback || err.code === 'CCV_SOURCE_CHANGED' || err.code === 'CCV_UNSUPPORTED_WIRE') {
          // A direct job or source error has no alternate execution path.
          error = err;
        } else if (!signal.aborted) {
          reportSwallowed('v2.cold-worker', err);
          metrics.publish({ fallback: true });
          try { value = await job.fallback(signal); } catch (cause) { error = cause; }
        }
      }
      if (this.jobs.get(key) === job) this.jobs.delete(key);
      for (const finish of job.listeners) finish(error, value);
    }
    this.running = false;
  }
}
