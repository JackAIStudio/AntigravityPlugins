import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CASCADE_PATH_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;
const AGENT_FINISHED_ID_RE = /^agent-finished-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-\d+)?$/i;
const TRAILING_UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const DEFAULT_CONFIG = Object.freeze({
  version: 1,
  idTtlMs: 120_000,
  contentWindowMs: 4_500,
  soundWindowMs: 2_500,
  suppressFocusedConversation: true,
});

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

export function normalizeUuid(value) {
  if (typeof value !== 'string') return '';
  const clean = value.trim().toLowerCase();
  return UUID_RE.test(clean) ? clean : '';
}

export function extractCascadeIdFromLocation(pathname = '', hash = '', search = '') {
  for (const part of [pathname, hash, search]) {
    if (typeof part !== 'string' || !part) continue;
    const match = part.match(CASCADE_PATH_RE);
    if (match) return match[1].toLowerCase();
  }
  return '';
}

export function extractCascadeIdFromOptions(options) {
  if (!options || typeof options !== 'object') return '';
  const direct = normalizeUuid(options.payload?.cascadeId || options.cascadeId);
  if (direct) return direct;
  if (typeof options.id === 'string') {
    const finished = options.id.trim().match(AGENT_FINISHED_ID_RE);
    if (finished) return finished[1].toLowerCase();
    const trailing = options.id.trim().match(TRAILING_UUID_RE);
    if (trailing) return trailing[1].toLowerCase();
  }
  return '';
}

function cleanText(value, maxLen = 240) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

export function classifyNotificationKind(options) {
  const id = cleanText(options?.id, 200);
  const body = cleanText(options?.body, 240);
  if (AGENT_FINISHED_ID_RE.test(id) || /^Agent finished(?::|$)/i.test(body)) {
    return 'agent-finished';
  }
  return 'general';
}

export function buildNotificationKeys(options, config = DEFAULT_CONFIG) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const id = cleanText(options?.id, 200);
  const title = cleanText(options?.title, 160);
  const body = cleanText(options?.body, 240);
  const cascadeId = extractCascadeIdFromOptions(options);
  const kind = classifyNotificationKind(options);
  const entries = [];

  if (id) {
    entries.push({ key: `id:${id}`, ttlMs: cfg.idTtlMs });
  }
  if (cascadeId && kind === 'agent-finished') {
    // 同一会话在短窗口内的完成通知合并（防止标题刚被自动改名引起重复弹窗）
    entries.push({ key: `cascade-finished:${cascadeId}`, ttlMs: cfg.contentWindowMs });
  }
  if (cascadeId && (title || body)) {
    entries.push({ key: `cascade-content:${cascadeId}:${title}\u0000${body}`, ttlMs: cfg.contentWindowMs });
  } else if (title || body) {
    entries.push({ key: `content:${title}\u0000${body}`, ttlMs: cfg.contentWindowMs });
  }
  if (!entries.length) {
    entries.push({ key: 'fallback:empty', ttlMs: cfg.contentWindowMs });
  }
  return entries;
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

export function isCascadeFocusedInAnyWindow(cascadeId, windows = []) {
  const target = normalizeUuid(cascadeId);
  if (!target || !Array.isArray(windows)) return null;
  for (const w of windows) {
    if (!w || typeof w !== 'object') continue;
    if (w.visible !== false && w.focused === true && normalizeUuid(w.cascadeId) === target) {
      return w.windowId || 'focused-window';
    }
  }
  return null;
}

export class NotificationDedupArbiter {
  constructor(config = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.seenNotifications = new Map();
    this.seenSounds = new Map();
    this.recentFocusedCascades = new Map();
    this.counters = {
      allowedNotifications: 0,
      suppressedDuplicates: 0,
      suppressedFocused: 0,
      allowedSounds: 0,
      suppressedSounds: 0,
    };
  }

  prune(now = Date.now()) {
    for (const [k, exp] of this.seenNotifications) {
      if (now >= exp) this.seenNotifications.delete(k);
    }
    for (const [k, exp] of this.seenSounds) {
      if (now >= exp) this.seenSounds.delete(k);
    }
    for (const [k, exp] of this.recentFocusedCascades) {
      if (now >= exp) this.recentFocusedCascades.delete(k);
    }
  }

  reserveNotification({ options, now = Date.now() }) {
    this.prune(now);
    const entries = buildNotificationKeys(options, this.config);
    for (const { key } of entries) {
      const exp = this.seenNotifications.get(key);
      if (exp !== undefined && now < exp) {
        this.counters.suppressedDuplicates += 1;
        return {
          reserved: false,
          allow: false,
          reason: 'duplicate',
          matchedKey: key,
          cascadeId: extractCascadeIdFromOptions(options),
        };
      }
    }
    const previous = new Map();
    for (const { key, ttlMs } of entries) {
      previous.set(key, this.seenNotifications.get(key));
      this.seenNotifications.set(key, now + ttlMs);
    }
    return {
      reserved: true,
      entries,
      previous,
      cascadeId: extractCascadeIdFromOptions(options),
    };
  }

  rollbackReservation(reservation) {
    if (!reservation?.reserved || !reservation.previous) return;
    for (const [key, prev] of reservation.previous) {
      if (prev === undefined) this.seenNotifications.delete(key);
      else this.seenNotifications.set(key, prev);
    }
  }

  finalizeNotification(reservation, { activeWindows = [], now = Date.now() } = {}) {
    if (!reservation?.reserved) return reservation;
    const { cascadeId } = reservation;
    if (this.config.suppressFocusedConversation && cascadeId) {
      const focusedWindowId = isCascadeFocusedInAnyWindow(cascadeId, activeWindows);
      if (focusedWindowId) {
        // 保持短期去重窗口防止其他后台窗口再次触发，但不封锁长达 2 分钟的 ID
        for (const { key } of reservation.entries) {
          this.seenNotifications.set(key, now + this.config.contentWindowMs);
        }
        this.recentFocusedCascades.set(cascadeId, now + this.config.soundWindowMs);
        this.counters.suppressedFocused += 1;
        return {
          allow: false,
          reason: 'focused_in_window',
          focusedWindowId,
          cascadeId,
        };
      }
    }
    this.counters.allowedNotifications += 1;
    return {
      allow: true,
      reason: 'winner',
      cascadeId,
    };
  }

  acquireNotification({ options, activeWindows = [], now = Date.now() }) {
    const reservation = this.reserveNotification({ options, now });
    if (!reservation.reserved) return reservation;
    return this.finalizeNotification(reservation, { activeWindows, now });
  }

  acquireSound({ soundFile = '', cascadeId = '', activeWindows = [], now = Date.now() } = {}) {
    this.prune(now);
    const cleanCascade = normalizeUuid(cascadeId);
    if (this.config.suppressFocusedConversation && cleanCascade) {
      const recentExp = this.recentFocusedCascades.get(cleanCascade);
      if ((recentExp !== undefined && now < recentExp) || isCascadeFocusedInAnyWindow(cleanCascade, activeWindows)) {
        this.counters.suppressedSounds += 1;
        return { allow: false, reason: 'focused_in_window', cascadeId: cleanCascade };
      }
    }
    const cleanSound = cleanText(soundFile, 200) || 'default';
    const key = `sound:${cleanSound}`;
    const exp = this.seenSounds.get(key);
    if (exp !== undefined && now < exp) {
      this.counters.suppressedSounds += 1;
      return { allow: false, reason: 'duplicate', matchedKey: key };
    }
    this.seenSounds.set(key, now + this.config.soundWindowMs);
    this.counters.allowedSounds += 1;
    return { allow: true, reason: 'winner' };
  }

  stats() {
    return { ...this.counters };
  }
}
