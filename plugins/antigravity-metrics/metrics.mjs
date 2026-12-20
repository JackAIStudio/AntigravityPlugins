import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fields, readVarint } from './proto.mjs';
import { readBackgroundTasks, summarizeBackgroundTasks } from './tasks.mjs';

export { fields, readVarint };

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
const UUID_DB = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.db$/i;
const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/g;
const MAX_PENDING_TOOL_TOKENS = 4000;
const MIN_TURN_ESTIMATE_DELTA = 50;
const BASELINE_SCAN_LIMIT = 20;
const BASELINE_REFRESH_MS = 60000;

export function estimateTokensFromText(text = '') {
  if (!text) return 0;
  const str = String(text);
  const cjk = (str.match(CJK_RE) || []).length;
  const other = Math.max(0, str.length - cjk);
  return Math.ceil(cjk * 0.72 + other / 3.8);
}

function extractStepTokens(row) {
  if (!(row.step_payload instanceof Uint8Array) || !row.step_payload.length) return 0;
  try {
    const top = fields(row.step_payload);
    if (row.step_type === USER_INPUT) {
      const userInput = sub(top, 19);
      const text = string(userInput, 2) || string(sub(userInput, 3), 1);
      return estimateTokensFromText(text);
    }
    if (row.step_type === PLANNER_RESPONSE) {
      const planner = sub(top, 20);
      const response = string(planner, 1) || string(planner, 8);
      const thought = string(planner, 3);
      let toolCallChars = 0;
      for (const callBytes of planner.get(7) || []) {
        if (callBytes instanceof Uint8Array) {
          const call = fields(callBytes);
          toolCallChars += string(call, 2).length + string(call, 3).length;
        }
      }
      return estimateTokensFromText(response) + estimateTokensFromText(thought) + Math.ceil(toolCallChars / 3.8);
    }
    // Tool step payloads may include large binary blobs; inspect bounded UTF-8 text only.
    const toolResult = sub(sub(top, 140), 2);
    const raw = first(toolResult, 1);
    if (raw instanceof Uint8Array && raw.length) {
      const sample = Buffer.from(raw.subarray(0, 16000)).toString('utf8');
      return Math.min(MAX_PENDING_TOOL_TOKENS, estimateTokensFromText(sample));
    }
    return 0;
  } catch {
    return 0;
  }
}

function readPendingSteps(db, coveredStepMax) {
  const cols = new Set(db.prepare("SELECT name FROM pragma_table_info('steps')").all().map(r => r.name));
  const activeFilter = cols.has('status') ? 'status NOT IN (4, 5)' : '1=1';
  const stepStats = db.prepare(`SELECT COUNT(*) AS n FROM steps WHERE ${activeFilter}`).get();
  const hasSteps = stepStats.n > 0;
  if (!hasSteps || !cols.has('step_payload') || coveredStepMax < -1) return { hasSteps, pendingTokens: 0 };
  let total = 0;
  const rows = db.prepare(
    `SELECT idx, step_type, step_payload FROM steps WHERE idx > ? AND ${activeFilter} AND step_payload IS NOT NULL ORDER BY idx`
  ).iterate(coveredStepMax);
  for (const row of rows) total += extractStepTokens(row);
  return { hasSteps, pendingTokens: total };
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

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

export function cleanModelLabel(value = '') {
  return String(value ?? '')
    .trim()
    .replace(/^select model,\s*current:\s*/i, '')
    .replace(/\s*[.,;。；]?\s*applies to\b.*$/i, '')
    .replace(/\.\s+.*$/, '')
    .trim();
}

export function normalizeModel(value = '') {
  return cleanModelLabel(value)
    .toLowerCase()
    .replace(/extra high|extra|xhigh/g, 'xhigh')
    .replace(/[^a-z0-9]/g, '');
}

// The database stores a stream duration, with no timing for individual chunks.
// Very short windows can reflect a single buffered delivery.
const MIN_STREAM_SECONDS = 2;
const MIN_SHORT_STREAM_SECONDS = 0.8;
const MAX_SHORT_STREAM_RATE = 500;
const hasGenerationTiming = record => Number.isSafeInteger(record.output) && record.output > 0
  && Number.isFinite(record.stream) && record.stream >= MIN_STREAM_SECONDS;
const hasShortGenerationTiming = record => Number.isSafeInteger(record.output) && record.output > 0
  && Number.isFinite(record.stream) && record.stream >= MIN_SHORT_STREAM_SECONDS && record.stream < MIN_STREAM_SECONDS
  && (record.output / record.stream) <= MAX_SHORT_STREAM_RATE;

function pickBaseline(baselines, modelKey) {
  const model = (modelKey && baselines?.byModel?.[modelKey]) || null;
  const initialContext = model?.initialContext ?? baselines?.globalInitialContext ?? null;
  return {
    speed: model?.speed ?? null,
    speedSampleCount: model?.speedSampleCount || 0,
    initialContext,
    initialContextFromModel: model?.initialContext != null,
  };
}

export function summarize(
  records,
  { lastUser = -1, selectedModel = '', catalog = [], pendingTokens = 0, working = false, hasSteps = false, baselines = null } = {}
) {
  const cleanSelected = cleanModelLabel(selectedModel);
  const valid = records.filter(r => r.estimated > 0 || r.input + r.cache > 0 || r.output > 0);
  const last = valid.at(-1);
  const selectedKey = normalizeModel(cleanSelected);
  const selected = catalog.find(m => normalizeModel(m.label) === selectedKey);
  const selectedLimit = selected?.limit || 0;
  const sum = (items, k) => items.reduce((n, r) => n + r[k], 0);
  const pending = Number.isFinite(pendingTokens) && pendingTokens > 0 ? Math.round(pendingTokens) : 0;

  if (!last) {
    const base = pickBaseline(baselines, selectedKey);
    const activeTurn = Boolean(working || hasSteps);
    const coldUsed = activeTurn
      ? (base.initialContext != null ? base.initialContext + pending : (pending > 0 ? pending : null))
      : null;
    const speed = base.speed;
    const speedSource = speed != null ? 'baseline' : 'none';
    const contextSource = coldUsed != null ? 'cold-estimate' : 'none';
    const hasEstimate = Boolean(activeTurn && (coldUsed != null || selectedLimit > 0 || speed != null));
    return {
      hasData: false,
      hasEstimate,
      used: coldUsed,
      exactUsed: null,
      pendingTokens: activeTurn ? pending : 0,
      usedEstimated: coldUsed != null,
      contextSource,
      baselineInitialContext: base.initialContext,
      limit: selectedLimit,
      percent: selectedLimit > 0 && coldUsed != null ? coldUsed / selectedLimit * 100 : null,
      actualInput: null,
      estimated: null,
      input: null,
      cache: null,
      latestOutput: null,
      latestThinking: null,
      latestResponse: null,
      turnOutput: 0,
      turnThinking: 0,
      turnResponse: 0,
      sessionOutput: 0,
      sessionInput: 0,
      sessionCache: 0,
      requestCount: 0,
      turnRequestCount: 0,
      lastRequest: -1,
      model: '',
      selectedModel: cleanSelected,
      modelChanged: false,
      ttft: null,
      stream: null,
      speed,
      latestSpeed: null,
      speedEstimated: speed != null,
      speedSource,
      speedSampleCount: 0,
      shortSpeedSampleCount: 0,
      baselineSpeedSampleCount: base.speedSampleCount,
      checkpoints: 0,
      modelMeta: {
        selectedModel: cleanSelected,
        limit: selectedLimit,
        baselineInitialContext: base.initialContext,
        baselineSpeed: base.speed,
        baselineSpeedSampleCount: base.speedSampleCount,
      },
    };
  }

  const turn = valid.filter(r => r.steps.some(s => s > lastUser));
  const lastModelKey = normalizeModel(last.model);
  const modelChanged = selectedKey && lastModelKey && selectedKey !== lastModelKey;
  const limit = modelChanged ? selectedLimit : last.limit || selectedLimit;
  const reported = valid.findLast(r => r.input + r.cache > 0);
  const hasReportedInput = Boolean(reported);
  const exactUsed = hasReportedInput ? reported.input + reported.cache : last.estimated;
  const applyTurnDelta = Boolean(working && pending >= MIN_TURN_ESTIMATE_DELTA);
  const used = applyTurnDelta ? exactUsed + pending : exactUsed;
  const usedEstimated = !hasReportedInput || applyTurnDelta;
  const contextSource = !hasReportedInput
    ? 'platform-estimate'
    : (applyTurnDelta ? 'turn-estimate' : 'exact');

  const activeModelKey = selectedKey || lastModelKey;
  const base = pickBaseline(baselines, activeModelKey);
  const modelRequests = valid.filter(r => activeModelKey && normalizeModel(r.model) === activeModelKey);
  const recent = modelRequests.at(-1);
  const samples = modelRequests.filter(hasGenerationTiming);
  const shortSamples = samples.length === 0 ? modelRequests.filter(hasShortGenerationTiming) : [];

  let speed = null, speedSource = 'none', speedEstimated = false;
  if (samples.length > 0) {
    speed = sum(samples, 'output') / sum(samples, 'stream');
    speedSource = 'session';
    speedEstimated = false;
  } else if (shortSamples.length > 0) {
    speed = sum(shortSamples, 'output') / sum(shortSamples, 'stream');
    speedSource = 'session-short';
    speedEstimated = true;
  } else if (base.speed != null) {
    speed = base.speed;
    speedSource = 'baseline';
    speedEstimated = true;
  }

  const latestSpeed = recent && hasGenerationTiming(recent) ? recent.output / recent.stream : null;
  return {
    hasData: true,
    hasEstimate: false,
    used,
    exactUsed,
    pendingTokens: applyTurnDelta ? pending : 0,
    usedEstimated,
    contextSource,
    baselineInitialContext: base.initialContext,
    limit,
    percent: limit > 0 ? used / limit * 100 : null,
    actualInput: hasReportedInput ? reported.input + reported.cache : last.input + last.cache,
    estimated: last.estimated,
    input: hasReportedInput ? reported.input : last.input,
    cache: hasReportedInput ? reported.cache : last.cache,
    latestOutput: recent?.output ?? null,
    latestThinking: recent?.thinking ?? null,
    latestResponse: recent?.response ?? null,
    turnOutput: sum(turn, 'output'),
    turnThinking: sum(turn, 'thinking'),
    turnResponse: sum(turn, 'response'),
    sessionOutput: sum(valid, 'output'),
    sessionInput: sum(valid, 'input'),
    sessionCache: sum(valid, 'cache'),
    requestCount: valid.length,
    turnRequestCount: turn.length,
    lastRequest: last.idx,
    model: last.model,
    selectedModel: cleanSelected,
    modelChanged: Boolean(modelChanged),
    ttft: recent?.ttft ?? null,
    stream: recent?.stream ?? null,
    speed,
    latestSpeed,
    speedEstimated,
    speedSource,
    speedSampleCount: samples.length,
    shortSpeedSampleCount: shortSamples.length,
    baselineSpeedSampleCount: base.speedSampleCount,
    checkpoints: new Set(valid.filter(r => r.checkpoint >= 0).map(r => r.checkpoint)).size,
    modelMeta: {
      selectedModel: cleanSelected || last.model,
      limit,
      baselineInitialContext: base.initialContext,
      baselineSpeed: base.speed,
      baselineSpeedSampleCount: base.speedSampleCount,
    },
  };
}

function fileSignature(file) {
  return [file, `${file}-wal`].map(p => { try { const s = fs.statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return ''; } }).join('|');
}

function readBaselineFile(file) {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 80 });
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!tables.has('gen_metadata')) return null;
    const hasUser = tables.has('steps')
      ? Boolean(db.prepare('SELECT 1 AS ok FROM steps WHERE step_type=? LIMIT 1').get(USER_INPUT)?.ok)
      : false;
    const speedByModel = new Map();
    let initialContext = null;
    let initialModelKey = '';
    let fallbackInitialContext = null;
    let fallbackInitialModelKey = '';
    for (const row of db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx').iterate()) {
      let r;
      try { r = parseRecord(row); } catch { continue; }
      const actual = r.input + r.cache;
      const key = normalizeModel(r.model);
      if (hasUser && key) {
        if (initialContext === null && actual > 0) {
          initialContext = actual;
          initialModelKey = key;
        } else if (fallbackInitialContext === null && r.estimated > 0) {
          fallbackInitialContext = r.estimated;
          fallbackInitialModelKey = key;
        }
      }
      if (key && hasGenerationTiming(r)) {
        const entry = speedByModel.get(key) || { output: 0, stream: 0, samples: 0 };
        entry.output += r.output;
        entry.stream += r.stream;
        entry.samples += 1;
        speedByModel.set(key, entry);
      }
    }
    if (initialContext === null && fallbackInitialContext !== null) {
      initialContext = fallbackInitialContext;
      initialModelKey = fallbackInitialModelKey;
    }
    return { speedByModel, initialContext, initialModelKey };
  } finally {
    db.close();
  }
}

export class Collector {
  constructor(root) {
    this.root = root;
    this.cache = new Map();
    this.baselineFiles = new Map();
    this.baselines = null;
    this.baselinesAt = -Infinity;
  }

  readBaselines(now = Date.now()) {
    if (this.baselines && now - this.baselinesAt < BASELINE_REFRESH_MS) return this.baselines;
    if (!fs.existsSync(this.root)) {
      this.baselines = { byModel: {}, globalInitialContext: null };
      this.baselinesAt = now;
      return this.baselines;
    }
    let candidates = [];
    try {
      candidates = fs.readdirSync(this.root)
        .filter(name => UUID_DB.test(name))
        .map(name => {
          const full = path.join(this.root, name);
          try {
            const st = fs.statSync(full);
            let mtime = st.mtimeMs;
            try { mtime = Math.max(mtime, fs.statSync(`${full}-wal`).mtimeMs); } catch {}
            return { name, full, mtime };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, BASELINE_SCAN_LIMIT);
    } catch {
      return this.baselines || { byModel: {}, globalInitialContext: null };
    }

    const activeNames = new Set(candidates.map(c => c.name));
    for (const key of this.baselineFiles.keys()) {
      if (!activeNames.has(key)) this.baselineFiles.delete(key);
    }

    const speedAgg = new Map();
    const initByModel = new Map();
    const globalInits = [];

    for (const { name, full } of candidates) {
      const sig = fileSignature(full);
      let entry = this.baselineFiles.get(name);
      if (!entry || entry.sig !== sig) {
        let summary = null;
        try { summary = readBaselineFile(full); } catch { summary = entry?.summary || null; }
        entry = { sig, summary };
        this.baselineFiles.set(name, entry);
      }
      const s = entry.summary;
      if (!s) continue;
      if (s.initialContext != null && s.initialModelKey) {
        globalInits.push(s.initialContext);
        const list = initByModel.get(s.initialModelKey) || [];
        list.push(s.initialContext);
        initByModel.set(s.initialModelKey, list);
      }
      for (const [modelKey, stat] of s.speedByModel) {
        const cur = speedAgg.get(modelKey) || { output: 0, stream: 0, samples: 0 };
        cur.output += stat.output;
        cur.stream += stat.stream;
        cur.samples += stat.samples;
        speedAgg.set(modelKey, cur);
      }
    }

    const byModel = {};
    const keys = new Set([...speedAgg.keys(), ...initByModel.keys()]);
    for (const key of keys) {
      const sp = speedAgg.get(key);
      const inits = initByModel.get(key) || [];
      byModel[key] = {
        speed: sp && sp.stream > 0 ? sp.output / sp.stream : null,
        speedSampleCount: sp?.samples || 0,
        initialContext: median(inits),
        initialContextSamples: inits.length,
      };
    }

    this.baselines = { byModel, globalInitialContext: median(globalInits) };
    this.baselinesAt = now;
    return this.baselines;
  }

  read(cid, selectedModel, catalog, { working = false, now = Date.now() } = {}) {
    const baselines = this.readBaselines(now);
    const validCid = /^[0-9a-f-]{36}$/i.test(cid);
    const file = validCid ? path.join(this.root, `${cid}.db`) : '';
    if (!validCid || !fs.existsSync(file)) {
      return {
        ...summarize([], { selectedModel, catalog, working: validCid && working, hasSteps: false, baselines }),
        workSeconds: null,
        backgroundTasks: summarizeBackgroundTasks([], now),
        observedAt: now,
      };
    }
    const sig = fileSignature(file);
    let cached = this.cache.get(cid);
    if (!cached || cached.sig !== sig) {
      const db = new DatabaseSync(file, { readOnly: true, timeout: 150 });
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
        const hasReportedRecord = records.some(r => r.input + r.cache > 0);
        let coveredStepMax = -1;
        for (const r of records) {
          if (hasReportedRecord && r.input + r.cache <= 0) continue;
          for (const s of r.steps) if (s > coveredStepMax) coveredStepMax = s;
        }
        // If records exist without step indices (legacy schema), avoid re-counting historical steps as pending.
        const pendingCursor = records.length > 0 && coveredStepMax < 0 ? -2 : coveredStepMax;
        let pending = { hasSteps: false, pendingTokens: 0 };
        try { pending = readPendingSteps(db, pendingCursor); } catch {}
        let rawTasks = [];
        try { rawTasks = readBackgroundTasks(db); } catch {}
        cached = {
          records, timing, rawTasks, pending,
          count: meta.n, last: meta.last, lastUser: user.last, sig, updatedAt: now,
        };
        this.cache.delete(cid); this.cache.set(cid, cached);
        while (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value);
      } finally { db.close(); }
    }
    const { intervals, runningSince, seconds } = cached.timing;
    const elapsed = working && runningSince !== null && runningSince <= now
      ? workSeconds([...intervals, [runningSince, now]])
      : seconds;
    return {
      ...summarize(cached.records, {
        lastUser: cached.lastUser,
        selectedModel,
        catalog,
        pendingTokens: cached.pending.pendingTokens,
        working,
        hasSteps: cached.pending.hasSteps,
        baselines,
      }),
      workSeconds: elapsed,
      backgroundTasks: summarizeBackgroundTasks(cached.rawTasks, now),
      observedAt: cached.updatedAt,
    };
  }
}
