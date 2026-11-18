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
  read(cid, selectedModel, catalog) {
    if (!/^[0-9a-f-]{36}$/i.test(cid)) return { hasData: false, limit: 0 };
    const file = path.join(this.root, `${cid}.db`);
    if (!fs.existsSync(file)) return { hasData: false, limit: 0 };
    const sig = [file, `${file}-wal`].map(p => { try { const s = fs.statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return ''; } }).join('|');
    let cached = this.cache.get(cid);
    if (!cached || cached.sig !== sig) {
      const db = new DatabaseSync(file, { readOnly: true, timeout: 80 });
      try {
        const meta = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(idx), -1) AS last FROM gen_metadata').get();
        const user = db.prepare('SELECT COALESCE(MAX(idx), -1) AS last FROM steps WHERE step_type=14').get();
        const reset = !cached || meta.n < cached.count || meta.last < cached.last || user.last < cached.lastUser;
        const records = reset ? [] : cached.records.filter(r => r.idx < cached.last);
        const q = reset ? db.prepare('SELECT idx,data FROM gen_metadata ORDER BY idx') : db.prepare('SELECT idx,data FROM gen_metadata WHERE idx>=? ORDER BY idx');
        const iterator = reset ? q.iterate() : q.iterate(cached.last);
        for (const row of iterator) records.push(parseRecord(row));
        cached = { records, count: meta.n, last: meta.last, lastUser: user.last, sig, updatedAt: Date.now() };
        this.cache.delete(cid); this.cache.set(cid, cached);
        while (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value);
      } finally { db.close(); }
    }
    return { ...summarize(cached.records, { lastUser: cached.lastUser, selectedModel, catalog }), observedAt: cached.updatedAt };
  }
}
