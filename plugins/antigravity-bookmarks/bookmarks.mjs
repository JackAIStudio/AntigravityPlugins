import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_LABEL_LENGTH = 120;
export const MAX_BOOKMARKS_PER_CONVERSATION = 200;

export function installedVersion(app = '/Applications/Antigravity.app') {
  try {
    const xml = fs.readFileSync(path.join(app, 'Contents/Info.plist'), 'utf8');
    return xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1] || '';
  } catch {
    return '';
  }
}

export function isSupported(version) {
  const match = typeof version === 'string' && version.trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!match) return false;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== MIN_SUPPORTED_VERSION[i]) return parts[i] > MIN_SUPPORTED_VERSION[i];
  }
  return true;
}

export function normalizeCid(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  return UUID_RE.test(trimmed) ? trimmed : '';
}

export function isValidUuid(value) {
  return normalizeCid(value) !== '';
}

export function isValidStepIndex(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000_000;
}

export function sanitizeLabel(value) {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.length <= MAX_LABEL_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_LABEL_LENGTH - 1)}…`;
}

export function sanitizeTimeMs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value);
  return undefined;
}

export function discoverHubs(dataRoot) {
  const dir = path.join(dataRoot, 'daemon');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => /^hub_\d+\.json$/.test(n)).flatMap(n => {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (!Number.isInteger(h.pid) || h.pid < 1 || !Number.isInteger(h.httpPort) || h.httpPort < 1 || h.httpPort > 65535) return [];
      process.kill(h.pid, 0);
      return [h];
    } catch {
      return [];
    }
  });
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidStepIndex(raw.stepIndex)) return null;
  const entry = {
    stepIndex: raw.stepIndex,
    createdAt: sanitizeTimeMs(raw.createdAt) ?? Date.now(),
  };
  const label = sanitizeLabel(raw.label);
  if (label) entry.label = label;
  const timeMs = sanitizeTimeMs(raw.timeMs);
  if (timeMs !== undefined) entry.timeMs = timeMs;
  return entry;
}

function normalizeConversationList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const byStep = new Map();
  for (const item of rawList) {
    const normalized = normalizeEntry(item);
    if (!normalized) continue;
    const prev = byStep.get(normalized.stepIndex);
    if (!prev) {
      byStep.set(normalized.stepIndex, normalized);
    } else {
      byStep.set(normalized.stepIndex, {
        stepIndex: normalized.stepIndex,
        createdAt: Math.min(prev.createdAt, normalized.createdAt),
        ...(normalized.label || prev.label ? { label: normalized.label || prev.label } : {}),
        ...(normalized.timeMs !== undefined ? { timeMs: normalized.timeMs } : prev.timeMs !== undefined ? { timeMs: prev.timeMs } : {}),
      });
    }
  }
  return [...byStep.values()]
    .sort((a, b) => a.stepIndex - b.stepIndex)
    .slice(0, MAX_BOOKMARKS_PER_CONVERSATION);
}

export class BookmarkStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.conversations = new Map();
    this.revision = 1;
    this.load();
  }

  load() {
    this.conversations.clear();
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const rawMap = parsed?.conversations;
      if (!rawMap || typeof rawMap !== 'object') return;
      for (const [rawCid, rawList] of Object.entries(rawMap)) {
        const cid = normalizeCid(rawCid);
        if (!cid) continue;
        const list = normalizeConversationList(rawList);
        if (list.length) this.conversations.set(cid, list);
      }
    } catch {
      this.conversations.clear();
    }
  }

  save() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const serialized = {
      version: 1,
      conversations: Object.fromEntries(
        [...this.conversations.entries()].sort(([a], [b]) => a.localeCompare(b)),
      ),
    };
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(serialized, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {}
  }

  list(cid) {
    const key = normalizeCid(cid);
    if (!key) return [];
    return (this.conversations.get(key) || []).map(item => ({ ...item }));
  }

  snapshotFor(ids = []) {
    const out = {};
    for (const rawId of ids) {
      const cid = normalizeCid(rawId);
      if (!cid || Object.prototype.hasOwnProperty.call(out, cid)) continue;
      out[cid] = this.list(cid);
    }
    return out;
  }

  applyRequest(request, now = Date.now()) {
    if (!request || typeof request !== 'object') {
      throw new Error('无效的收藏请求');
    }
    const action = request.action;
    const cid = normalizeCid(request.cid);
    if (!cid) throw new Error('无效的会话编号');

    if (action === 'clear') {
      const existed = this.conversations.delete(cid);
      if (existed) {
        this.revision += 1;
        this.save();
      }
      return { ok: true, action, cid, bookmarked: false, items: [] };
    }

    const stepIndex = request.stepIndex;
    if (!isValidStepIndex(stepIndex)) throw new Error('无法定位这一轮对话');

    const current = this.conversations.get(cid) || [];
    const idx = current.findIndex(item => item.stepIndex === stepIndex);
    const label = sanitizeLabel(request.label);
    const timeMs = sanitizeTimeMs(request.timeMs);

    if (action === 'remove') {
      if (idx >= 0) {
        const next = current.filter(item => item.stepIndex !== stepIndex);
        if (next.length) this.conversations.set(cid, next);
        else this.conversations.delete(cid);
        this.revision += 1;
        this.save();
      }
      return { ok: true, action, cid, stepIndex, bookmarked: false, items: this.list(cid) };
    }

    if (action === 'enrich') {
      if (idx < 0) {
        return { ok: true, action, cid, stepIndex, bookmarked: false, items: this.list(cid) };
      }
      const existing = current[idx];
      const nextLabel = label || existing.label;
      const nextTimeMs = timeMs !== undefined ? timeMs : existing.timeMs;
      if (nextLabel !== existing.label || nextTimeMs !== existing.timeMs) {
        const updated = {
          stepIndex: existing.stepIndex,
          createdAt: existing.createdAt,
          ...(nextLabel ? { label: nextLabel } : {}),
          ...(nextTimeMs !== undefined ? { timeMs: nextTimeMs } : {}),
        };
        const next = current.slice();
        next[idx] = updated;
        this.conversations.set(cid, next);
        this.revision += 1;
        this.save();
      }
      return { ok: true, action, cid, stepIndex, bookmarked: true, items: this.list(cid) };
    }

    if (action === 'toggle' || action === 'add') {
      if (idx >= 0) {
        if (action === 'toggle') {
          const next = current.filter(item => item.stepIndex !== stepIndex);
          if (next.length) this.conversations.set(cid, next);
          else this.conversations.delete(cid);
          this.revision += 1;
          this.save();
          return { ok: true, action, cid, stepIndex, bookmarked: false, items: this.list(cid) };
        }
        // action === 'add' on existing entry: update metadata if provided.
        const existing = current[idx];
        const nextLabel = label || existing.label;
        const nextTimeMs = timeMs !== undefined ? timeMs : existing.timeMs;
        if (nextLabel !== existing.label || nextTimeMs !== existing.timeMs) {
          const next = current.slice();
          next[idx] = {
            stepIndex: existing.stepIndex,
            createdAt: existing.createdAt,
            ...(nextLabel ? { label: nextLabel } : {}),
            ...(nextTimeMs !== undefined ? { timeMs: nextTimeMs } : {}),
          };
          this.conversations.set(cid, next);
          this.revision += 1;
          this.save();
        }
        return { ok: true, action, cid, stepIndex, bookmarked: true, items: this.list(cid) };
      }

      if (current.length >= MAX_BOOKMARKS_PER_CONVERSATION) {
        throw new Error(`单条会话最多收藏 ${MAX_BOOKMARKS_PER_CONVERSATION} 轮`);
      }

      const entry = {
        stepIndex,
        createdAt: sanitizeTimeMs(now) ?? Date.now(),
        ...(label ? { label } : {}),
        ...(timeMs !== undefined ? { timeMs } : {}),
      };
      const next = [...current, entry].sort((a, b) => a.stepIndex - b.stepIndex);
      this.conversations.set(cid, next);
      this.revision += 1;
      this.save();
      return { ok: true, action, cid, stepIndex, bookmarked: true, items: this.list(cid) };
    }

    throw new Error('不支持的收藏操作');
  }
}
