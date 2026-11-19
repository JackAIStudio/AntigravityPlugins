import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function readVarint(bytes, cursor) {
  let n = 0n;
  for (let shift = 0n; shift <= 63n; shift += 7n) {
    if (cursor.i >= bytes.length) throw new Error('Truncated protobuf');
    const b = bytes[cursor.i++];
    n |= BigInt(b & 127) << shift;
    if (!(b & 128)) return n;
  }
  throw new Error('Invalid protobuf varint');
}

// Views only: large prompts are skipped, never decoded or retained.
export function fields(bytes = new Uint8Array()) {
  const out = new Map();
  const c = { i: 0 };
  while (c.i < bytes.length) {
    const tag = Number(readVarint(bytes, c));
    const field = tag >>> 3, wire = tag & 7;
    let value;
    if (wire === 0) value = readVarint(bytes, c);
    else if (wire === 2 || wire === 1 || wire === 5) {
      const size = wire === 2 ? Number(readVarint(bytes, c)) : wire === 1 ? 8 : 4;
      if (!Number.isSafeInteger(size) || size < 0 || c.i + size > bytes.length) throw new Error('Invalid protobuf length');
      value = bytes.subarray(c.i, c.i + size); c.i += size;
    } else throw new Error('Unsupported protobuf wire type');
    const previous = out.get(field);
    if (previous) previous.push(value); else out.set(field, [value]);
  }
  return out;
}

const first = (f, k) => f.get(k)?.[0];
const sub = (f, k) => fields(first(f, k) instanceof Uint8Array ? first(f, k) : undefined);
const number = (f, k, fallback = 0) => typeof first(f, k) === 'bigint' ? Number(first(f, k)) : fallback;
const string = (f, k) => first(f, k) instanceof Uint8Array ? Buffer.from(first(f, k)).toString('utf8') : '';
const duration = (f, k) => {
  if (!f.has(k)) return null;
  const d = sub(f, k);
  const seconds = number(d, 1), nanos = number(d, 2);
  return Number.isSafeInteger(seconds) && nanos < 1e9 ? seconds + nanos / 1e9 : null;
};

const USER_INPUT = 14;
const PLANNER_RESPONSE = 15;
const RUNNING = 2;
const GENERATING = 8;
const WAITING = 9;
const TERMINAL_STATUSES = new Set([3, 6, 7, 12]); // Done, canceled, error, interrupted.

function timestamp(f, k) {
  const time = sub(f, k);
  const seconds = number(time, 1), nanos = number(time, 2);
  if (seconds <= 0 || seconds > 253402300799 || nanos >= 1e9) return null;
  return seconds * 1000 + nanos / 1e6;
}

function workStep(row) {
  const metadata = fields(row.metadata);
  const isModel = row.step_type === PLANNER_RESPONSE;
  if (!isModel && !metadata.has(4)) return null; // tool_call

  // created_at precedes the model's first token. Tools have their own started_at.
  const start = timestamp(metadata, isModel ? 1 : 32);
  let end = timestamp(metadata, 8) ?? (isModel ? timestamp(metadata, 7) : null);
  if (start === null || (end !== null && end < start)) return null;

  const intervals = [];
  let runningSince = start;
  for (const value of sub(metadata, 26).get(1) || []) {
    const transition = fields(value);
    const at = timestamp(transition, 2);
    if (at === null || at < start || (end !== null && at > end)) continue;
    const status = number(transition, 1);
    if (status === WAITING) {
      if (runningSince !== null && at >= runningSince) intervals.push([runningSince, at]);
      runningSince = null;
    } else if (status === RUNNING || status === GENERATING) {
      runningSince ??= at;
    } else if (TERMINAL_STATUSES.has(status)) {
      end ??= at;
      break;
    }
  }
  if (end !== null && runningSince !== null && end >= runningSince) intervals.push([runningSince, end]);
  const active = end === null && (row.status === RUNNING || (isModel && row.status === GENERATING));
  return { intervals, runningSince: active ? runningSince : null };
}

function workSeconds(intervals) {
  if (!intervals.length) return null;
  let elapsed = 0, coveredUntil = -Infinity;
  for (const [start, end] of intervals.toSorted((a, b) => a[0] - b[0])) {
    elapsed += Math.max(0, end - Math.max(start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, end);
  }
  return elapsed / 1000;
}

function readWorkTiming(db, lastUser) {
  const intervals = [];
  let runningSince = null;
  const schema = db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('steps') WHERE name IN ('status', 'metadata')").get();
  if (schema.n < 2) return { intervals, runningSince, seconds: null };
  const rows = db.prepare(`SELECT idx, step_type, status, metadata FROM steps
    WHERE step_type <> ? AND status NOT IN (4, 5) AND metadata IS NOT NULL`).iterate(USER_INPUT);
  for (const row of rows) {
    let step;
    try { step = workStep(row); } catch { continue; } // Leave token statistics available if a timing record is unreadable.
    if (!step) continue;
    intervals.push(...step.intervals);
    if (row.idx > lastUser && step.runningSince !== null) {
      runningSince = Math.min(runningSince ?? Infinity, step.runningSince);
    }
  }
  return { intervals, runningSince, seconds: workSeconds(intervals) };
}

export function parseRecord(row) {
  const top = fields(row.data), chat = sub(top, 1), usage = sub(chat, 4);
  const start = sub(chat, 9), context = sub(start, 10);
  const indices = [];
  for (const value of top.get(2) || []) {
    if (typeof value === 'bigint') indices.push(Number(value));
    else { const c = { i: 0 }; while (c.i < value.length) indices.push(Number(readVarint(value, c))); }
  }
  const checkpointRaw = first(start, 2);
  return {
    idx: row.idx, steps: indices, model: string(chat, 21) || string(chat, 19),
    input: number(usage, 2), output: number(usage, 3), cache: number(usage, 5),
    thinking: number(usage, 9), response: number(usage, 10),
    estimated: number(context, 1), limit: number(context, 4),
    ttft: duration(chat, 11), stream: duration(chat, 12),
    checkpoint: checkpointRaw === 18446744073709551615n ? -1 : Number(checkpointRaw ?? -1),
  };
}

export function normalizeModel(value = '') {
  return value.toLowerCase().replace(/^select model, current:\s*/, '').replace(/extra high|extra|xhigh/g, 'xhigh').replace(/[^a-z0-9]/g, '');
}

// The database stores a stream duration, with no timing for individual chunks.
// Very short windows can reflect a single buffered delivery.
const MIN_STREAM_SECONDS = 2;
const hasGenerationTiming = record => Number.isSafeInteger(record.output) && record.output > 0
  && Number.isFinite(record.stream) && record.stream >= MIN_STREAM_SECONDS;

export function summarize(records, { lastUser = -1, selectedModel = '', catalog = [] } = {}) {
  const valid = records.filter(r => r.estimated > 0 || r.input + r.cache > 0 || r.output > 0);
  const last = valid.at(-1);
  const selectedKey = normalizeModel(selectedModel);
  const selected = catalog.find(m => normalizeModel(m.label) === selectedKey);
  if (!last) return { hasData: false, selectedModel, limit: selected?.limit || 0 };
  const turn = valid.filter(r => r.steps.some(s => s > lastUser));
  const sum = (items, k) => items.reduce((n, r) => n + r[k], 0);
  const lastModelKey = normalizeModel(last.model);
  const modelChanged = selectedKey && lastModelKey && selectedKey !== lastModelKey;
  const limit = modelChanged ? selected?.limit || 0 : last.limit || selected?.limit || 0;
  const used = Math.max(last.estimated, last.input + last.cache);
  const activeModelKey = selectedKey || lastModelKey;
  const modelRequests = valid.filter(r => activeModelKey && normalizeModel(r.model) === activeModelKey);
  const recent = modelRequests.at(-1);
  const samples = modelRequests.filter(hasGenerationTiming);
  const speed = samples.length > 0 ? sum(samples, 'output') / sum(samples, 'stream') : null;
  const latestSpeed = recent && hasGenerationTiming(recent) ? recent.output / recent.stream : null;
  return {
    hasData: true, used, limit, percent: limit > 0 ? used / limit * 100 : null,
    actualInput: last.input + last.cache, estimated: last.estimated,
    input: last.input, cache: last.cache,
    latestOutput: recent?.output ?? null, latestThinking: recent?.thinking ?? null, latestResponse: recent?.response ?? null,
    turnOutput: sum(turn, 'output'), turnThinking: sum(turn, 'thinking'), turnResponse: sum(turn, 'response'),
    sessionOutput: sum(valid, 'output'), sessionInput: sum(valid, 'input'), sessionCache: sum(valid, 'cache'),
    requestCount: valid.length, turnRequestCount: turn.length, lastRequest: last.idx,
    model: last.model, selectedModel, modelChanged: Boolean(modelChanged),
    ttft: recent?.ttft ?? null, stream: recent?.stream ?? null, speed, latestSpeed, speedSampleCount: samples.length,
    checkpoints: new Set(valid.filter(r => r.checkpoint >= 0).map(r => r.checkpoint)).size,
  };
}

export class Collector {
  constructor(root) { this.root = root; this.cache = new Map(); }
  read(cid, selectedModel, catalog, { working = false, now = Date.now() } = {}) {
    if (!/^[0-9a-f-]{36}$/i.test(cid)) return { hasData: false, limit: 0 };
    const file = path.join(this.root, `${cid}.db`);
    if (!fs.existsSync(file)) return { hasData: false, limit: 0 };
    const sig = [file, `${file}-wal`].map(p => { try { const s = fs.statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return ''; } }).join('|');
    let cached = this.cache.get(cid);
    if (!cached || cached.sig !== sig) {
      const db = new DatabaseSync(file, { readOnly: true, timeout: 80 });
      try {
        db.exec('BEGIN');
        const meta = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(idx), -1) AS last FROM gen_metadata').get();
        const user = db.prepare('SELECT COALESCE(MAX(idx), -1) AS last FROM steps WHERE step_type=?').get(USER_INPUT);
        const reset = !cached || meta.n < cached.count || meta.last < cached.last || user.last < cached.lastUser;
        const records = reset ? [] : cached.records.filter(r => r.idx < cached.last);
        const q = reset ? db.prepare('SELECT idx,data FROM gen_metadata ORDER BY idx') : db.prepare('SELECT idx,data FROM gen_metadata WHERE idx>=? ORDER BY idx');
        const iterator = reset ? q.iterate() : q.iterate(cached.last);
        for (const row of iterator) records.push(parseRecord(row));
        const timing = readWorkTiming(db, user.last);
        cached = { records, timing, count: meta.n, last: meta.last, lastUser: user.last, sig, updatedAt: now };
        this.cache.delete(cid); this.cache.set(cid, cached);
        while (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value);
      } finally { db.close(); }
    }
    const { intervals, runningSince, seconds } = cached.timing;
    const elapsed = working && runningSince !== null && runningSince <= now
      ? workSeconds([...intervals, [runningSince, now]])
      : seconds;
    return { ...summarize(cached.records, { lastUser: cached.lastUser, selectedModel, catalog }), workSeconds: elapsed, observedAt: cached.updatedAt };
  }
}
