import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const VALID_MODES = ['always', 'follow', 'off'];
export const DEFAULT_CONFIG = Object.freeze({
  version: 1,
  autoplayMode: 'always',
  rememberVolume: true,
  rememberedMuted: false,
  rememberedVolume: 1,
  loop: false,
  syncTime: false,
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

export function normalizeAutoplayMode(value, fallback = DEFAULT_CONFIG.autoplayMode) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase();
  return VALID_MODES.includes(clean) ? clean : fallback;
}

export function normalizeVolume(value, fallback = DEFAULT_CONFIG.rememberedVolume) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 100) / 100;
}

export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CONFIG };
  }
  const autoplayMode = normalizeAutoplayMode(raw.autoplayMode, DEFAULT_CONFIG.autoplayMode);
  const rememberVolume = typeof raw.rememberVolume === 'boolean'
    ? raw.rememberVolume
    : DEFAULT_CONFIG.rememberVolume;
  const rememberedMuted = typeof raw.rememberedMuted === 'boolean'
    ? raw.rememberedMuted
    : DEFAULT_CONFIG.rememberedMuted;
  const rememberedVolume = normalizeVolume(raw.rememberedVolume, DEFAULT_CONFIG.rememberedVolume);
  const loop = typeof raw.loop === 'boolean' ? raw.loop : DEFAULT_CONFIG.loop;
  const syncTime = typeof raw.syncTime === 'boolean' ? raw.syncTime : DEFAULT_CONFIG.syncTime;
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
    ? Math.trunc(raw.updatedAt)
    : undefined;
  return {
    version: 1,
    autoplayMode,
    rememberVolume,
    rememberedMuted,
    rememberedVolume,
    loop,
    syncTime,
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

export function formatModeLabel(mode) {
  switch (normalizeAutoplayMode(mode)) {
    case 'follow':
      return '仅切歌续播（follow）';
    case 'off':
      return '手动播放（off）';
    default:
      return '总是自动播放（always）';
  }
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

export class AudioPlayerStore {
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
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const serialized = {
      version: 1,
      autoplayMode: this.config.autoplayMode,
      rememberVolume: this.config.rememberVolume,
      rememberedMuted: this.config.rememberedMuted,
      rememberedVolume: this.config.rememberedVolume,
      loop: this.config.loop,
      syncTime: this.config.syncTime,
      ...(this.config.updatedAt !== undefined ? { updatedAt: this.config.updatedAt } : {}),
    };
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(serialized, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {}
  }

  snapshot() {
    return {
      autoplayMode: this.config.autoplayMode,
      rememberVolume: this.config.rememberVolume,
      rememberedMuted: this.config.rememberedMuted,
      rememberedVolume: this.config.rememberedVolume,
      loop: this.config.loop,
      syncTime: this.config.syncTime,
      ...(this.config.updatedAt !== undefined ? { updatedAt: this.config.updatedAt } : {}),
    };
  }

  applyRequest(request, now = Date.now()) {
    if (!request || typeof request !== 'object') {
      throw new Error('无效的配置请求');
    }
    const action = request.action;
    const ts = typeof now === 'number' && Number.isFinite(now) && now > 0 ? Math.trunc(now) : Date.now();

    if (action === 'setConfig') {
      let changed = false;
      const next = { ...this.config };

      if (request.autoplayMode !== undefined) {
        const cleanMode = normalizeAutoplayMode(request.autoplayMode, '');
        if (!cleanMode) throw new Error('不支持的自动播放模式');
        if (next.autoplayMode !== cleanMode) {
          next.autoplayMode = cleanMode;
          changed = true;
        }
      }
      if (request.rememberVolume !== undefined) {
        if (typeof request.rememberVolume !== 'boolean') throw new Error('无效的音量记忆开关');
        if (next.rememberVolume !== request.rememberVolume) {
          next.rememberVolume = request.rememberVolume;
          changed = true;
        }
      }
      if (request.loop !== undefined) {
        if (typeof request.loop !== 'boolean') throw new Error('无效的循环播放开关');
        if (next.loop !== request.loop) {
          next.loop = request.loop;
          changed = true;
        }
      }
      if (request.syncTime !== undefined) {
        if (typeof request.syncTime !== 'boolean') throw new Error('无效的同进度对比开关');
        if (next.syncTime !== request.syncTime) {
          next.syncTime = request.syncTime;
          changed = true;
        }
      }

      if (changed) {
        this.config = { ...next, updatedAt: ts };
        this.revision += 1;
        this.save();
      }
      return { ok: true, action, changed, config: this.snapshot(), revision: this.revision };
    }

    if (action === 'rememberAudio') {
      if (typeof request.muted !== 'boolean' && (typeof request.volume !== 'number' || !Number.isFinite(request.volume))) {
        throw new Error('无效的音频音量状态');
      }
      const nextMuted = typeof request.muted === 'boolean' ? request.muted : this.config.rememberedMuted;
      const nextVolume = typeof request.volume === 'number' && Number.isFinite(request.volume)
        ? normalizeVolume(request.volume, this.config.rememberedVolume)
        : this.config.rememberedVolume;
      const changed = this.config.rememberedMuted !== nextMuted || this.config.rememberedVolume !== nextVolume;
      if (changed) {
        this.config = {
          ...this.config,
          rememberedMuted: nextMuted,
          rememberedVolume: nextVolume,
          updatedAt: ts,
        };
        this.revision += 1;
        this.save();
      }
      return { ok: true, action, changed, config: this.snapshot(), revision: this.revision };
    }

    if (action === 'resetRemembered') {
      const changed = this.config.rememberedMuted !== false || this.config.rememberedVolume !== 1;
      if (changed) {
        this.config = {
          ...this.config,
          rememberedMuted: false,
          rememberedVolume: 1,
          updatedAt: ts,
        };
        this.revision += 1;
        this.save();
      }
      return { ok: true, action, changed, config: this.snapshot(), revision: this.revision };
    }

    throw new Error('不支持的配置操作');
  }
}
