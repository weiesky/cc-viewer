// Stats Worker — background thread generating per-project stats JSON.
// wire-v2 (1.7.0): the scan unit is a v2 SESSION DIRECTORY — usage/model come
// from journal req/done lines, previews from main-conversation event slices;
// nothing goes through the adapter (a full replay per tick would be pure
// waste, review P1). Legacy v1 *.jsonl files are no longer counted — their
// numbers return once the user migrates (ccv convert / the migrate prompt).
import { parentPort } from 'node:worker_threads';
import { readFileSync, existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, basename, dirname, sep } from 'node:path';
import { listSessionDirNames, iterateJsonlTolerant } from './v2/replay.js';
import { captureFile, changed } from './v2/read-boundary.js';
import { StatsSourceCache, sameFile } from './stats-source-cache.js';
import { writeJsonAtomic } from './json-store.js';
import { dirSizeSync } from './v2/layout.js';
import { isDiscardableSession } from './v2/session-select.js';
import { reportSwallowed } from '../lib/error-report.js';
import {
  INTER_SESSION_TYPES, isSystemText, extractUserTexts, isSuggestionMode,
  collectPromptsFromEvents, sortEpochFiles,
} from './user-prompt-extract.js';
import { aggregateRecords, parseDailyFileName } from './proxy/proxy-stats.js';

// Prompt/preview extraction moved to the shared server/lib/user-prompt-extract.js
// (also feeds the V2Writer prompts.jsonl cache and the log-list read side).
// Re-exported here so existing importers/tests keep working.
export { INTER_SESSION_TYPES, isSystemText, extractUserTexts };

// 统计 schema 版本号，新增统计字段时递增，强制旧缓存失效重新解析
// v9: v2 session-dir units (files map keyed `sessions/<sid>`), journal-based counts
// v10: per-session `size` = recursive session-dir bytes (was journal-only);
//      `journalSize` carries the incremental-cache key
// v11: discardable sessions (quota-probe orphans) excluded — the bump
//      invalidates pre-discard caches so their probe units can't be reused
//      back into filesStats, which lets the discard check sit AFTER the
//      cache-reuse branch (cache hits skip the journal head scan entirely)
// v12: proxyStats field (proxy retry detail aggregation from per-day
//      proxy_YYYY-MM-DD.jsonl shards; the bump invalidates v10 caches written
//      by the pre-rebase feat/proxy-stats branch and v11 caches that lack the
//      proxy fields). The per-file records cache lives in worker memory only
//      and is never persisted into the stats JSON.
const STATS_VERSION = 12;

// Independent per-source folds let a late completion update just the
// journal. An older epoch can also change without invalidating later ones.
const sessionCache = new StatsSourceCache(12 * 1024 * 1024);

function newJournal() {
  return {
    models: Object.create(null), reqs: new Map(), done: new Set(), main: [],
    totals: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    weight: 0,
  };
}

function addUsage(target, usage) {
  target.input_tokens += usage.in || 0;
  target.output_tokens += usage.out || 0;
  target.cache_read_input_tokens += usage.cr || 0;
  target.cache_creation_input_tokens += usage.cw || 0;
}

function consumeJournal(state, rows) {
  const { models, reqs, done, main, totals } = state;
  for (const line of rows) {
    const { seq, model } = line;
    if (line.ph === 'req' && !reqs.has(seq)) {
      reqs.set(seq, model);
      state.weight += 128 + (typeof model === 'string' ? model.length * 2 : 0);
      if (model) {
        if (!models[model]) {
          models[model] = { count: 0, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
          state.weight += 256;
        }
        models[model].count++;
      }
      if (line.kind === 'main' && typeof line.msgTo === 'number') {
        main.push({ seq, epoch: line.epoch, msgTo: line.msgTo });
        state.weight += 96;
      }
    } else if (line.ph === 'done' && !done.has(seq)) {
      done.add(seq);
      state.weight += 64;
      if (!line.usage) continue;
      // Attribute at completion time. A later req must not acquire an
      // orphan done, and even a done without usage consumes its seq.
      const owner = reqs.get(seq);
      if (owner) addUsage(models[owner], line.usage);
      addUsage(totals, line.usage);
    }
  }
}

function consumeEpoch(state, rows) {
  function* events() {
    for (const ev of rows) {
      // ctl/replace-tail contributes previews but never excludes a turn.
      if (isSuggestionMode(ev.msgs)) state.suggestions.add(ev.seq);
      yield ev;
    }
  }
  collectPromptsFromEvents(events(), state);
}

// Optional inputs must not take a healthy journal or sibling shard down.
// A changed *read* still invalidates the snapshot and must reach the retry.
function optionalInput(read) {
  try { return read(); } catch (err) {
    if (!['EACCES', 'EPERM', 'EBUSY', 'EIO', 'ENOTDIR', 'EISDIR', 'ELOOP', 'EMFILE', 'ENFILE'].includes(err.code)) throw err;
    reportSwallowed('stats-worker.optional-input', err);
    return null;
  }
}

function optionalFile(path) {
  return optionalInput(() => captureFile(path, { skipNonFile: true }));
}

function parseSessionDir(journal, epochsInOrder) {
  const { models, reqs, main, totals } = sessionCache.fold(journal, newJournal, consumeJournal, s => s.weight);
  const suggestionSeqs = new Set();
  const previews = new Set();
  for (const source of epochsInOrder) {
    const epoch = optionalInput(() => sessionCache.fold(source, () => ({ suggestions: new Set() }), consumeEpoch,
      s => s.suggestions.size * 64 + s.out.length * 320));
    if (!epoch) continue;
    for (const seq of epoch.suggestions) suggestionSeqs.add(seq);
    for (const text of epoch.out) previews.add(text);
  }

  // Turn/session tracking over main req lines — the v1 wire-growth formula,
  // driven by journal msgTo counts instead of message arrays.
  let turnCount = 0;
  let maxMsgLen = 0;
  const epochs = new Set();
  main.sort((a, b) => a.seq - b.seq);
  for (const r of main) {
    if (suggestionSeqs.has(r.seq)) continue;
    if (typeof r.epoch === 'number') epochs.add(r.epoch);
    const len = r.msgTo;
    if (len < maxMsgLen * 0.5 && (maxMsgLen - len) > 4) maxMsgLen = 0; // /clear-style shrink
    if (len > maxMsgLen) {
      maxMsgLen = len;
      turnCount++;
    }
  }

  return {
    models,
    summary: { requestCount: reqs.size, sessionCount: epochs.size, turnCount, ...totals },
    preview: Array.from(previews),
  };
}

function sessionInputs(dir) {
  const journal = captureFile(join(dir, 'journal.jsonl'));
  if (!journal) return null;
  const main = join(dir, 'conversations', 'main');
  const folder = optionalInput(() => statSync(main, { bigint: true, throwIfNoEntry: false }));
  const names = folder?.isDirectory() ? optionalInput(() => readdirSync(main)) : [];
  const epochs = sortEpochFiles(names || []).map(name => optionalInput(() =>
    captureFile(join(main, name)))).filter(Boolean);
  // Check the nearest surviving ancestor too: removing an entire channel
  // doesn't touch the journal or any surviving epoch.
  const parent = folder || optionalInput(() => statSync(dirname(main), { bigint: true, throwIfNoEntry: false })) ||
    statSync(dir, { bigint: true });
  return { journal, epochs, directory: parent.ctimeNs, meta: optionalFile(join(dir, 'meta.json')) };
}

function sameSession(a, b) {
  if (!a || !b) return a === b;
  return a.directory === b.directory && sameFile(a.journal, b.journal) && sameFile(a.meta, b.meta) &&
    a.epochs.length === b.epochs.length && a.epochs.every((e, i) =>
      e.path === b.epochs[i].path && sameFile(e, b.epochs[i]));
}

function newerThanCache(inputs, output) {
  const written = BigInt(output.version.split('/')[0]);
  return inputs.directory >= written ||
    [inputs.journal, inputs.meta, ...inputs.epochs].some(src => src && BigInt(src.version.split('/')[1]) >= written);
}

function listProxyFiles(projectDir) {
  return readdirSync(projectDir).filter(f => f.startsWith('proxy_') && f.endsWith('.jsonl')).sort();
}

function buildProjectStats(projectDir, projectName, targets) {
  const statsFile = join(projectDir, `${projectName}.json`);
  const output = captureFile(statsFile);
  const sessionDirNames = listSessionDirNames(projectDir).sort();
  const proxyFiles = listProxyFiles(projectDir);
  const empty = !sessionDirNames.length && !proxyFiles.length;
  // A targeted scan of every session (common in single-session projects)
  // consumes nothing from the previous JSON. Avoid loading its previews and
  // proxy details while assembling the replacement.
  let existing = null;
  if (output && (empty || sessionDirNames.some(name => !targets?.has(`sessions/${name}`)))) {
    try {
      existing = JSON.parse(readFileSync(statsFile, 'utf-8'));
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      reportSwallowed('stats-worker.invalid-cache', err);
    }
  }

  const sessions = new Map();
  const proxies = new Map();
  const sessionRoot = join(projectDir, 'sessions');
  const remaining = new Set();
  const shardNames = new Set(proxyFiles);
  proxyCache.prune(path => dirname(path) === projectDir && !shardNames.has(basename(path)));
  // Only clear a previous v12 aggregate after a successful, empty listing.
  // Never discard a legacy cache or replace an unreadable session with zero.
  if (empty) {
    sessionCache.prune(path => path.startsWith(sessionRoot + sep));
    // A missing sessions root could be a transient mount or migration.
    if (existing?.summary?.fileCount && !statSync(sessionRoot, { throwIfNoEntry: false })?.isDirectory()) return;
    if (existing?._v !== STATS_VERSION || existing.project !== projectName ||
        (!existing.summary?.fileCount && !existing.proxyStats?.summary?.totalRequests)) return;
  }

  const filesStats = {};
  const topModels = Object.create(null);

  for (const dirName of sessionDirNames) {
    const unitKey = `sessions/${dirName}`;
    const sessionDir = join(projectDir, unitKey);
    try {
      const inputs = sessionInputs(sessionDir);
      sessions.set(sessionDir, inputs);
      if (!inputs) continue;
      const { journal, epochs } = inputs;
      remaining.add(journal.path);
      for (const epoch of epochs) remaining.add(epoch.path);
      const journalSize = journal.size;
      // Match the workspace reader: Node rounds fractional milliseconds
      // for Date on ordinary Stats but truncates them on BigIntStats.
      const lastModified = statSync(journal.path).mtime.toISOString();
      const cached = existing?._v === STATS_VERSION && existing.files?.[unitKey];
      // v12 has no epoch manifest. On a disk hit check ctime as well:
      // equal-length edits, replacements and removals can leave the journal
      // untouched. A targeted update always validates the actual sources.
      if (!targets?.has(unitKey) && cached && cached.journalSize === journalSize &&
          cached.lastModified === lastModified && output &&
          !newerThanCache(inputs, output)) {
        filesStats[unitKey] = cached;
        continue;
      }
      if (isDiscardableSession(sessionDir)) continue;
      const parsed = parseSessionDir(journal, epochs);
      filesStats[unitKey] = {
        ...parsed, size: dirSizeSync(sessionDir), journalSize, lastModified,
      };
    } catch (err) {
      if (err.code === 'CCV_SOURCE_CHANGED' && sessions.has(sessionDir)) throw err;
      reportSwallowed('stats-worker.session-parse-failed', new Error(`${dirName}: ${err.message}`));
      continue;
    }
  }

  sessionCache.prune(path => path.startsWith(sessionRoot + sep) && !remaining.has(path));

  // No parsable session yet (dirs without journals) — keep whatever exists,
  // unless proxy shards are present (they alone justify a stats write).
  if (!empty && Object.keys(filesStats).length === 0 && !proxyFiles.length) return;

  // 计算全局汇总
  let totalRequests = 0;
  let totalSessions = 0;
  let totalTurns = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCacheCreation = 0;

  for (const f of Object.values(filesStats)) {
    for (const [model, data] of Object.entries(f.models || {})) {
      topModels[model] = (topModels[model] || 0) + data.count;
    }
    totalRequests += f.summary.requestCount;
    totalSessions += f.summary.sessionCount || 0;
    totalTurns += f.summary.turnCount || 0;
    totalInput += f.summary.input_tokens;
    totalOutput += f.summary.output_tokens;
    totalCacheRead += f.summary.cache_read_input_tokens;
    totalCacheCreation += f.summary.cache_creation_input_tokens;
  }

  existing = null; // Release stale previews and proxy details before aggregation.
  const proxyStats = aggregateProxyStats(projectDir, proxyFiles, proxies);
  const stats = {
    _v: STATS_VERSION,
    project: projectName,
    updatedAt: new Date().toISOString(),
    models: topModels,
    files: filesStats,
    summary: {
      requestCount: totalRequests,
      sessionCount: totalSessions,
      turnCount: totalTurns,
      fileCount: Object.keys(filesStats).length,
      input_tokens: totalInput,
      output_tokens: totalOutput,
      cache_read_input_tokens: totalCacheRead,
      cache_creation_input_tokens: totalCacheCreation,
    },
    proxyStats,
  };

  // Compare the captured inputs and the output generation after folding.
  // A competing writer or an append triggers a bounded retry, never an
  // overwrite of a newer snapshot with a stale one.
  writeJsonAtomic(statsFile, stats, { validate: () => {
    if (!sameFile(output, captureFile(statsFile)) ||
        !sameNames(sessionDirNames, listSessionDirNames(projectDir).sort()) ||
        !sameNames([...proxies.keys()], listProxyFiles(projectDir))) throw changed();
    for (const [dir, inputs] of sessions) {
      if (!sameSession(inputs, sessionInputs(dir))) throw changed();
    }
    for (const [name, source] of proxies) {
      if (!sameFile(source, optionalFile(join(projectDir, name)))) throw changed();
    }
  } });
}

function sameNames(a, b) {
  return a.length === b.length && a.every((name, i) => b[i] === name);
}

function generateProjectStats(projectDir, projectName, targets) {
  for (let attempt = 0; ; attempt++) {
    try {
      buildProjectStats(projectDir, projectName, targets);
      return true;
    } catch (err) {
      if (err.code === 'CCV_SOURCE_CHANGED' && attempt < 2) continue;
      parentPort?.postMessage({ type: 'error', message: `Failed to update stats: ${err.message}` });
      return false;
    }
  }
}

const proxyCache = new StatsSourceCache(8 * 1024 * 1024);
const detail = Symbol('proxyDetail');

// Aggregate only the fields used by aggregateRecords for unusually large
// rows. Restore complete recent records (including unknown extension fields)
// by byte range after the global stable sort selects the last 50.
function consumeProxy(state, rows, options) {
  let offset, bytes;
  options.onLine = (pos, length) => { offset = pos; bytes = length; };
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        (row.retry_codes != null && !Array.isArray(row.retry_codes))) continue;
    if (bytes <= 4096) {
      state.records.push(row);
      state.weight += 384 + bytes * 2;
    } else {
      const { ts, path, model, profile_id, profile_name, retry_codes, attempts, retries, duration_ms, final_status } = row;
      const record = { ts, path, model, profile_id, profile_name, retry_codes, attempts, retries, duration_ms, final_status,
        [detail]: { offset, bytes, path: options.source.path } };
      state.records.push(record);
      state.weight += 512 + JSON.stringify(record).length * 2;
    }
  }
}

function aggregateProxyStats(projectDir, proxyFiles, sources) {
  // Optional retention (review P2): per-day shards otherwise grow without
  // bound and every one participates in aggregation forever. Opt-in via
  // CCV_PROXY_STATS_RETAIN_DAYS=N — shards dated older than N days ago are
  // deleted before aggregation. Deliberately OFF by default:
  // silently deleting a user's detail history is a policy the user must
  // choose, so without the env var nothing is ever removed.
  const retainDays = parseInt(process.env.CCV_PROXY_STATS_RETAIN_DAYS, 10);
  if (Number.isFinite(retainDays) && retainDays > 0) {
    const cutoff = new Date(Date.now() - retainDays * 86400000);
    const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
    proxyFiles = proxyFiles.filter((f) => {
      const date = parseDailyFileName(f); // strict proxy_YYYY-MM-DD.jsonl; unparsable names are never deleted
      if (!date || date >= cutoffStr) return true;
      try { unlinkSync(join(projectDir, f)); } catch { return true; }
      return false;
    });
    const retained = new Set(proxyFiles);
    proxyCache.prune(path => dirname(path) === projectDir && !retained.has(basename(path)));
  }

  const records = [];
  for (const name of proxyFiles) {
    const source = optionalFile(join(projectDir, name));
    sources.set(name, source);
    if (!source) continue;
    const day = optionalInput(() => proxyCache.fold(source, () => ({ records: [], weight: 0 }), consumeProxy, s => s.weight));
    if (day) for (const row of day.records) records.push(row);
  }
  const stats = aggregateRecords(records);
  stats.recentRecords = stats.recentRecords.map(row => {
    if (!row[detail]) return row;
    const { offset, bytes, path } = row[detail];
    const source = sources.get(basename(path));
    const [full] = iterateJsonlTolerant(path, { source, startOffset: offset, endOffset: offset + bytes + 1 });
    if (!full) throw changed();
    return full;
  });
  return stats;
}

/**
 * 扫描 logDir 下所有项目目录，逐个生成统计
 */
function scanAllProjects(logDir, scanId) {
  let failed = false;
  try {
    const entries = readdirSync(logDir, { withFileTypes: true });
    const projects = new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name));
    // Drop state for projects that disappeared entirely.
    const prefix = join(logDir, sep);
    const removed = path => path.startsWith(prefix) && !projects.has(path.slice(prefix.length).split(sep, 1)[0]);
    sessionCache.prune(removed);
    proxyCache.prune(removed);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const projectDir = join(logDir, entry.name);
      if (!generateProjectStats(projectDir, entry.name, null)) failed = true;
    }
  } catch (err) {
    failed = true;
    parentPort?.postMessage({ type: 'error', message: `scan-all failed: ${err.message}` });
  }
  const reply = { type: 'scan-all-done' };
  if (scanId != null) reply.scanId = scanId;
  if (failed) reply.failed = true;
  parentPort?.postMessage(reply);
}

function unitKey(file) {
  const path = String(file || '').replaceAll('\\', '/');
  return path.includes('/sessions/') ? `sessions/${basename(path)}` : basename(path);
}

// Worker 消息处理
parentPort?.on('message', (msg) => {
  switch (msg.type) {
    case 'init': {
      const { logDir, projectName } = msg;
      const projectDir = join(logDir, projectName);
      if (existsSync(projectDir)) {
        generateProjectStats(projectDir, projectName, null);
        parentPort?.postMessage({ type: 'init-done', projectName });
      }
      break;
    }
    case 'update': {
      const { logDir, projectName, logFile } = msg;
      const projectDir = join(logDir, projectName);
      // logFile is a session DIR path from the live feed (v2); the unit key is
      // `sessions/<sid>`. A legacy basename is passed through harmlessly (it
      // just never matches a unit → plain incremental run).
      const targets = new Set((msg.logFiles || [logFile]).map(unitKey));
      if (existsSync(projectDir)) {
        generateProjectStats(projectDir, projectName, targets);
        parentPort?.postMessage({ type: 'update-done', projectName, logFile: unitKey(logFile) });
      }
      break;
    }
    case 'scan-all': {
      const { logDir } = msg;
      scanAllProjects(logDir, msg.scanId);
      break;
    }
  }
});
