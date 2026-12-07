import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/;

export const VALID_MODES = ['auto', 'first-only', 'manual'];
export const VALID_FOCUS_STRATEGIES = ['latest', 'overall'];
export const VALID_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'extra_high'];
export const PRESET_MODELS = Object.freeze([
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', desc: '推荐 · 深度概括，低档 ~6 秒' },
  { id: 'gemini-pro-latest', label: 'Gemini Pro Latest', desc: '旗舰 Pro · 均衡精准' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', desc: '最新主力 Flash · ~3 秒' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', desc: '超轻量极速 · ~1 秒' },
]);

export const DEFAULT_KEYCHAIN_SERVICE = 'antigravity-gemini-api';
export const DEFAULT_KEYCHAIN_ACCOUNT = 'jkgiftkey';

export const DEFAULT_CONFIG = Object.freeze({
  version: 1,
  mode: 'auto',
  focusStrategy: 'latest',
  model: 'gemini-4-hydrogen',
  thinkingLevel: 'low',
  updateEveryTurns: 3,
  keychainService: DEFAULT_KEYCHAIN_SERVICE,
  keychainAccount: DEFAULT_KEYCHAIN_ACCOUNT,
});

const MAX_STATE_ENTRIES = 1000;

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

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function normalizeMode(value, fallback = DEFAULT_CONFIG.mode) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase();
  return VALID_MODES.includes(clean) ? clean : fallback;
}

export function normalizeFocusStrategy(value, fallback = DEFAULT_CONFIG.focusStrategy) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase();
  return VALID_FOCUS_STRATEGIES.includes(clean) ? clean : fallback;
}

export function normalizeModel(value, fallback = DEFAULT_CONFIG.model) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().replace(/^models\//, '');
  return MODEL_ID_RE.test(clean) ? clean : fallback;
}

export function normalizeThinkingLevel(value, fallback = DEFAULT_CONFIG.thinkingLevel) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase();
  if (clean === 'xhigh' || clean === 'extrahigh') return 'extra_high';
  return VALID_THINKING_LEVELS.includes(clean) ? clean : fallback;
}

export function normalizeUpdateEveryTurns(value, fallback = DEFAULT_CONFIG.updateEveryTurns) {
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(20, Math.max(1, Math.round(n)));
}

export function normalizeKeychainName(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim();
  return clean && clean.length <= 120 && !/[\r\n\0]/.test(clean) ? clean : fallback;
}

export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONFIG };
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
    ? Math.trunc(raw.updatedAt)
    : undefined;
  return {
    version: 1,
    mode: normalizeMode(raw.mode, DEFAULT_CONFIG.mode),
    focusStrategy: normalizeFocusStrategy(raw.focusStrategy, DEFAULT_CONFIG.focusStrategy),
    model: normalizeModel(raw.model, DEFAULT_CONFIG.model),
    thinkingLevel: normalizeThinkingLevel(raw.thinkingLevel, DEFAULT_CONFIG.thinkingLevel),
    updateEveryTurns: normalizeUpdateEveryTurns(raw.updateEveryTurns, DEFAULT_CONFIG.updateEveryTurns),
    keychainService: normalizeKeychainName(raw.keychainService, DEFAULT_KEYCHAIN_SERVICE),
    keychainAccount: normalizeKeychainName(raw.keychainAccount, DEFAULT_KEYCHAIN_ACCOUNT),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

export function formatModeLabel(mode) {
  switch (normalizeMode(mode)) {
    case 'first-only':
      return '仅首轮中文化（first-only）';
    case 'manual':
      return '仅手动触发（manual）';
    default:
      return '自动中文化 + 随进度更新（auto）';
  }
}

export function formatFocusStrategyLabel(strategy) {
  return normalizeFocusStrategy(strategy) === 'overall'
    ? '全篇主线（overall）'
    : '最新焦点（latest）';
}

export function maskApiKey(key) {
  if (typeof key !== 'string') return '';
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 8) return `${clean.slice(0, 2)}...${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

export function discoverHubs(dataRoot) {
  const dir = path.join(dataRoot, 'daemon');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => /^hub_\d+\.json$/.test(n)).flatMap(n => {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (!Number.isInteger(h.pid) || h.pid < 1 || !Number.isInteger(h.httpPort) || h.httpPort < 1 || h.httpPort > 65535) return [];
      if (typeof h.csrfToken !== 'string' || !h.csrfToken) return [];
      process.kill(h.pid, 0);
      return [h];
    } catch {
      return [];
    }
  });
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch {}
}

export class ConfigStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.config = { ...DEFAULT_CONFIG };
    this.revision = 1;
    this.load();
  }

  load() {
    this.config = { ...DEFAULT_CONFIG };
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      this.config = normalizeConfig(parsed);
    } catch {
      this.config = { ...DEFAULT_CONFIG };
    }
  }

  save() {
    atomicWriteJson(this.filePath, this.config);
  }

  snapshot() {
    return {
      mode: this.config.mode,
      focusStrategy: this.config.focusStrategy,
      model: this.config.model,
      thinkingLevel: this.config.thinkingLevel,
      updateEveryTurns: this.config.updateEveryTurns,
      keychainService: this.config.keychainService,
      keychainAccount: this.config.keychainAccount,
      ...(this.config.updatedAt !== undefined ? { updatedAt: this.config.updatedAt } : {}),
    };
  }

  update(patch, now = Date.now()) {
    if (!patch || typeof patch !== 'object') throw new Error('无效的配置更新');
    const next = { ...this.config };
    let changed = false;

    if ('mode' in patch) {
      const v = normalizeMode(patch.mode, '');
      if (!v) throw new Error('不支持的更新模式');
      if (next.mode !== v) { next.mode = v; changed = true; }
    }
    if ('focusStrategy' in patch) {
      const v = normalizeFocusStrategy(patch.focusStrategy, '');
      if (!v) throw new Error('不支持的概括重心');
      if (next.focusStrategy !== v) { next.focusStrategy = v; changed = true; }
    }
    if ('model' in patch) {
      const v = normalizeModel(patch.model, '');
      if (!v) throw new Error('无效的 Gemini 模型 ID');
      if (next.model !== v) { next.model = v; changed = true; }
    }
    if ('thinkingLevel' in patch) {
      const v = normalizeThinkingLevel(patch.thinkingLevel, '');
      if (!v) throw new Error('不支持的思考深度');
      if (next.thinkingLevel !== v) { next.thinkingLevel = v; changed = true; }
    }
    if ('updateEveryTurns' in patch) {
      const v = normalizeUpdateEveryTurns(patch.updateEveryTurns, NaN);
      if (!Number.isFinite(v)) throw new Error('无效的轮次间隔');
      if (next.updateEveryTurns !== v) { next.updateEveryTurns = v; changed = true; }
    }
    if ('keychainAccount' in patch) {
      const v = normalizeKeychainName(patch.keychainAccount, '');
      if (!v) throw new Error('无效的钥匙串账户名');
      if (next.keychainAccount !== v) { next.keychainAccount = v; changed = true; }
    }

    if (changed) {
      next.updatedAt = typeof now === 'number' && Number.isFinite(now) && now > 0 ? Math.trunc(now) : Date.now();
      this.config = next;
      this.revision += 1;
      this.save();
    }
    return { changed, config: this.snapshot(), revision: this.revision };
  }
}

function normalizeConversationRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    lastWrittenTitle: typeof raw.lastWrittenTitle === 'string' ? raw.lastWrittenTitle : '',
    lastWrittenAt: Number.isFinite(raw.lastWrittenAt) ? Math.trunc(raw.lastWrittenAt) : 0,
    lastSummarizedTurns: Number.isInteger(raw.lastSummarizedTurns) && raw.lastSummarizedTurns >= 0 ? raw.lastSummarizedTurns : 0,
    lastSummarizedStepCount: Number.isInteger(raw.lastSummarizedStepCount) && raw.lastSummarizedStepCount >= 0 ? raw.lastSummarizedStepCount : 0,
    locked: Boolean(raw.locked),
    lockedReason: raw.lockedReason === 'manual-lock' || raw.lockedReason === 'user-edited' ? raw.lockedReason : '',
    lastModel: typeof raw.lastModel === 'string' ? raw.lastModel : '',
    lastUpdatedAt: Number.isFinite(raw.lastUpdatedAt) ? Math.trunc(raw.lastUpdatedAt) : 0,
    lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
  };
}

export class TitleStateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.conversations = {};
    this.revision = 1;
    this.load();
  }

  load() {
    this.conversations = {};
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || !parsed.conversations || typeof parsed.conversations !== 'object') return;
      for (const [cid, rec] of Object.entries(parsed.conversations)) {
        if (!isValidUuid(cid)) continue;
        const clean = normalizeConversationRecord(rec);
        if (clean) this.conversations[cid] = clean;
      }
    } catch {
      this.conversations = {};
    }
  }

  save() {
    const entries = Object.entries(this.conversations);
    if (entries.length > MAX_STATE_ENTRIES) {
      entries.sort((a, b) => (b[1].lastUpdatedAt || 0) - (a[1].lastUpdatedAt || 0));
      this.conversations = Object.fromEntries(entries.slice(0, MAX_STATE_ENTRIES));
    }
    atomicWriteJson(this.filePath, { version: 1, conversations: this.conversations });
  }

  get(cid) {
    return isValidUuid(cid) ? this.conversations[cid] || null : null;
  }

  put(cid, patch, now = Date.now()) {
    if (!isValidUuid(cid)) throw new Error('无效的会话编号');
    const prev = this.conversations[cid] || normalizeConversationRecord({});
    const next = normalizeConversationRecord({
      ...prev,
      ...patch,
      lastUpdatedAt: Math.trunc(now),
    });
    this.conversations[cid] = next;
    this.revision += 1;
    this.save();
    return next;
  }

  setLocked(cid, locked, reason = '', now = Date.now()) {
    const nextLocked = Boolean(locked);
    const nextReason = nextLocked ? (reason === 'user-edited' ? 'user-edited' : 'manual-lock') : '';
    return this.put(cid, { locked: nextLocked, lockedReason: nextReason }, now);
  }

  lockedMap() {
    const out = {};
    for (const [cid, rec] of Object.entries(this.conversations)) {
      if (rec.locked) out[cid] = rec.lockedReason || 'manual-lock';
    }
    return out;
  }

  stats() {
    const values = Object.values(this.conversations);
    return {
      tracked: values.length,
      locked: values.filter(v => v.locked).length,
      summarized: values.filter(v => Boolean(v.lastWrittenTitle)).length,
    };
  }
}

export class KeychainStore {
  constructor({
    service = DEFAULT_KEYCHAIN_SERVICE,
    account = DEFAULT_KEYCHAIN_ACCOUNT,
    runner = execFileSync,
    env = process.env,
    platform = process.platform,
  } = {}) {
    this.service = service;
    this.account = account;
    this.runner = runner;
    this.env = env;
    this.platform = platform;
    this.cached = null;
  }

  configure({ service, account } = {}) {
    let changed = false;
    if (service && service !== this.service) { this.service = service; changed = true; }
    if (account && account !== this.account) { this.account = account; changed = true; }
    if (changed) this.cached = null;
  }

  invalidate() {
    this.cached = null;
  }

  readRaw({ useCache = true } = {}) {
    if (useCache && this.cached && Date.now() - this.cached.at < 30000) {
      return this.cached.result;
    }

    let result = { key: '', source: 'none', account: this.account };
    if (this.platform === 'darwin') {
      const queries = [
        ['find-generic-password', '-s', this.service, '-a', this.account, '-w'],
        ['find-generic-password', '-s', this.service, '-w'],
      ];
      for (const args of queries) {
        try {
          const out = String(this.runner('security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
          if (out) {
            result = { key: out, source: 'keychain', account: this.account };
            break;
          }
        } catch {}
      }
    }

    if (!result.key) {
      const envKey = String(this.env?.GEMINI_API_KEY || this.env?.GOOGLE_API_KEY || '').trim();
      if (envKey) {
        result = { key: envKey, source: 'env', account: this.env?.GEMINI_API_KEY ? 'GEMINI_API_KEY' : 'GOOGLE_API_KEY' };
      }
    }

    this.cached = { at: Date.now(), result };
    return result;
  }

  getKey() {
    return this.readRaw().key;
  }

  saveKey(rawKey, account = this.account) {
    if (this.platform !== 'darwin') throw new Error('仅支持在 macOS 上写入钥匙串');
    const clean = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!clean || clean.length < 16 || /[\s\r\n\0]/.test(clean)) {
      throw new Error('请输入有效的 Gemini API Key（不能包含空白字符）');
    }
    const cleanAccount = normalizeKeychainName(account, this.account);
    this.runner('security', [
      'add-generic-password',
      '-U',
      '-s', this.service,
      '-a', cleanAccount,
      '-l', `Antigravity Gemini API (${cleanAccount})`,
      '-w', clean,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    this.account = cleanAccount;
    this.cached = { at: Date.now(), result: { key: clean, source: 'keychain', account: cleanAccount } };
    return this.status();
  }

  status() {
    const info = this.readRaw();
    return {
      configured: Boolean(info.key),
      source: info.source,
      service: this.service,
      account: info.account,
      masked: maskApiKey(info.key),
    };
  }
}
