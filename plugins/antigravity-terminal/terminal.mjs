import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_CONFIG = Object.freeze({
  terminalApp: 'Terminal',
  runGitStatus: true,
});

export const MIN_SUPPORTED_VERSION = [2, 32, 0];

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

export function readConfig(configFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    const terminalApp = typeof raw?.terminalApp === 'string' && raw.terminalApp.trim()
      ? raw.terminalApp.trim()
      : DEFAULT_CONFIG.terminalApp;
    const runGitStatus = typeof raw?.runGitStatus === 'boolean'
      ? raw.runGitStatus
      : DEFAULT_CONFIG.runGitStatus;
    return { terminalApp, runGitStatus };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function resolveDirectoryFromUri(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\0')) return '';
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.hostname && url.hostname !== 'localhost') return '';
      const decoded = fileURLToPath(url);
      if (!decoded || decoded.includes('\0')) return '';
      return path.resolve(decoded);
    } catch {
      return '';
    }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return '';
  if (!path.isAbsolute(trimmed)) return '';
  return path.resolve(trimmed);
}

export function validateLocalDirectory(raw) {
  const candidate = resolveDirectoryFromUri(raw);
  if (!candidate) return '';
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isDirectory()) return '';
    return fs.realpathSync(candidate);
  } catch {
    return '';
  }
}

export function pickLocalDirectory(rawList) {
  const list = Array.isArray(rawList) ? rawList : [rawList];
  for (const item of list) {
    const dir = validateLocalDirectory(item);
    if (dir) return dir;
  }
  return '';
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function buildLaunchScript({ dir, scriptPath, runGitStatus = true }) {
  const lines = [
    '#!/bin/sh',
    `rm -f -- ${shellQuote(scriptPath)}`,
    `cd -- ${shellQuote(dir)} || exit 1`,
    "printf '\\033[2J\\033[3J\\033[H'",
  ];
  if (runGitStatus) {
    lines.push(
      'if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
      "  printf '\\033[2m$ git status\\033[0m\\n'",
      '  git status',
      "  printf '\\n'",
      'fi',
    );
  }
  lines.push('exec "${SHELL:-/bin/zsh}" -l');
  return `${lines.join('\n')}\n`;
}

export function cleanupStaleScripts(launchDir, { maxAgeMs = 10 * 60 * 1000, now = Date.now() } = {}) {
  if (!fs.existsSync(launchDir)) return 0;
  let removed = 0;
  for (const name of fs.readdirSync(launchDir)) {
    if (!/^open-[0-9a-f-]+\.command$/i.test(name)) continue;
    const full = path.join(launchDir, name);
    try {
      const stat = fs.statSync(full);
      if (now - stat.mtimeMs > maxAgeMs) {
        fs.rmSync(full, { force: true });
        removed += 1;
      }
    } catch {}
  }
  return removed;
}

export async function openInTerminal(rawPaths, {
  launchDir = path.join(os.homedir(), 'Library/Application Support/Antigravity Terminal/launch'),
  terminalApp = DEFAULT_CONFIG.terminalApp,
  runGitStatus = DEFAULT_CONFIG.runGitStatus,
  spawner = spawn,
} = {}) {
  const dir = pickLocalDirectory(rawPaths);
  if (!dir) throw new Error('未找到该项目对应的本机目录。');

  fs.mkdirSync(launchDir, { recursive: true, mode: 0o700 });
  cleanupStaleScripts(launchDir);

  const scriptPath = path.join(launchDir, `open-${crypto.randomUUID()}.command`);
  const content = buildLaunchScript({ dir, scriptPath, runGitStatus });
  fs.writeFileSync(scriptPath, content, { mode: 0o700 });

  try {
    await new Promise((resolve, reject) => {
      const child = spawner('/usr/bin/open', ['-a', terminalApp, scriptPath], { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr?.on('data', chunk => { stderr += String(chunk); });
      child.once('error', reject);
      child.once('close', code => {
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `无法启动终端应用「${terminalApp}」（退出码 ${code}）`));
      });
    });
  } catch (error) {
    try { fs.rmSync(scriptPath, { force: true }); } catch {}
    throw error;
  }

  return { dir, scriptPath, terminalApp, runGitStatus };
}
