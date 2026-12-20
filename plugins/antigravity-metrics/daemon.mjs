import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Collector } from './metrics.mjs';
import { QuotaCache } from './quotas.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const home = os.homedir();
const dataRoot = path.join(home, '.gemini/antigravity');
const support = path.join(home, 'Library/Application Support/Antigravity');
const preferenceFile = path.join(home, 'Library/Application Support/Antigravity Metrics/preferences.json');
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8');
const collector = new Collector(path.join(dataRoot, 'conversations'));
const sessions = new Map();
let stopped = false, ticking = false, catalog = [], catalogAt = 0;
const log = message => console.log(`${new Date().toISOString()} ${message}`);
const getJson = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(2500) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const quotas = new QuotaCache(async hub => {
  const r = await fetch(`http://127.0.0.1:${hub.httpPort}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, {
    method: 'POST', body: '{}', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'X-Codeium-Csrf-Token': hub.csrfToken },
  });
  if (!r.ok) { const error = new Error(`Quota HTTP ${r.status}`); error.status = r.status; throw error; }
  return r.json();
});

function readQuotaVisibility() {
  try { return JSON.parse(fs.readFileSync(preferenceFile, 'utf8'))?.showClaudeGptQuota !== false; }
  catch { return true; }
}
let showClaudeGptQuota = readQuotaVisibility();
let preferenceError = false;
function saveQuotaVisibility(value) {
  if (typeof value !== 'boolean' || value === showClaudeGptQuota) return;
  const temporary = `${preferenceFile}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(preferenceFile), { recursive: true });
    fs.writeFileSync(temporary, `${JSON.stringify({ showClaudeGptQuota: value })}\n`, { mode: 0o600 });
    fs.renameSync(temporary, preferenceFile);
    showClaudeGptQuota = value;
    preferenceError = false;
  } catch {
    if (!preferenceError) log('Could not save the Claude/GPT quota display preference');
    preferenceError = true;
  }
}

function hubs() {
  const dir = path.join(dataRoot, 'daemon');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(x => /^hub_\d+\.json$/.test(x)).flatMap(name => {
    try { const h = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); process.kill(h.pid, 0); return [h]; } catch { return []; }
  });
}
async function refreshCatalog(hub) {
  if (Date.now() - catalogAt < 60000 && catalog.length) return;
  const r = await fetch(`http://127.0.0.1:${hub.httpPort}/exa.language_server_pb.LanguageServerService/GetAvailableModels`, {
    method: 'POST', body: '{}', signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'X-Codeium-Csrf-Token': hub.csrfToken },
  });
  if (!r.ok) throw new Error(`Catalog HTTP ${r.status}`);
  const data = await r.json();
  catalog = Object.entries(data.response?.models || {}).map(([id, model]) => {
    let config = {};
    try { config = JSON.parse(model.modelExperiments?.experiments?.CASCADE_USE_EXPERIMENT_CHECKPOINTER?.stringValue || '{}'); } catch {}
    return { id, label: model.displayName || id, limit: Number(config.max_token_limit) || 0 };
  });
  catalogAt = Date.now();
}
async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const session = { ws, pending: new Map(), seq: 0, scriptId: null, busy: false, lastPayload: null };
  session.send = (method, params = {}) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error('Disconnected'));
    const id = ++session.seq;
    const timer = setTimeout(() => { session.pending.delete(id); reject(new Error('CDP timeout')); }, 2500);
    session.pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', event => {
    try {
      const msg = JSON.parse(event.data), pending = session.pending.get(msg.id);
      if (pending) { clearTimeout(pending.timer); session.pending.delete(msg.id); msg.error ? pending.reject(new Error(msg.error.message)) : pending.resolve(msg.result); }
    } catch {}
  });
  ws.addEventListener('close', () => {
    for (const p of session.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Disconnected')); }
    session.pending.clear(); if (sessions.get(target.id) === session) sessions.delete(target.id);
  });
  ws.addEventListener('error', () => {});
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error('CDP connection timeout')); }, 2500);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP connection failed')); }, { once: true });
  });
  await session.send('Page.enable');
  const added = await session.send('Page.addScriptToEvaluateOnNewDocument', { source });
  session.scriptId = added.identifier;
  await session.send('Runtime.evaluate', { expression: source });
  sessions.set(target.id, session);
  log('Attached context meter to Antigravity window');
  return session;
}
async function update(session, hub) {
  if (session.busy) return;
  session.busy = true;
  try {
    const state = await session.send('Runtime.evaluate', { expression: 'window.__antigravityContextMeterV1?.inspect()', returnByValue: true });
    const view = state.result?.value;
    if (!view) { await session.send('Runtime.evaluate', { expression: source }); return; }
    saveQuotaVisibility(view.quotaVisibilityChange);
    const now = Date.now();
    let p;
    try { p = collector.read(view.cid, view.selectedModel, catalog, { working: view.working, now }); }
    catch {
      const last = session.lastPayload;
      const sameScope = last && last.cid === view.cid;
      p = { ...(sameScope ? last : {}), error: true };
    }
    p = { ...p, cid: view.cid, working: view.working, updatedAt: now, quotas: quotas.read(hub), showClaudeGptQuota, preferenceError };
    session.lastPayload = p;
    await session.send('Runtime.evaluate', { expression: `window.__antigravityContextMeterV1?.update(${JSON.stringify(p)})` });
  } catch {} finally { session.busy = false; }
}
async function tick() {
  if (ticking || stopped) return;
  ticking = true;
  try {
    const liveHubs = hubs();
    quotas.retain(liveHubs);
    if (!liveHubs.length) return;
    for (const hub of liveHubs) void quotas.refresh(hub);
    await refreshCatalog(liveHubs[0]).catch(() => {});
    const port = Number(fs.readFileSync(path.join(support, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
    const allowedPorts = new Set(liveHubs.flatMap(h => [String(h.httpPort), String(h.httpsPort)]));
    const pages = targets.filter(t => {
      try { const u = new URL(t.url); return t.type === 'page' && ['127.0.0.1', 'localhost'].includes(u.hostname) && allowedPorts.has(u.port); } catch { return false; }
    });
    const ids = new Set(pages.map(t => t.id));
    for (const [id, s] of sessions) if (!ids.has(id)) { s.ws.close(); sessions.delete(id); }
    for (const target of pages) {
      const session = sessions.get(target.id) || await attach(target);
      const port = new URL(target.url).port;
      const hub = liveHubs.find(h => [String(h.httpPort), String(h.httpsPort)].includes(port));
      await update(session, hub);
    }
  } catch {} finally { ticking = false; }
}
async function shutdown() {
  if (stopped) return;
  stopped = true; clearInterval(timer);
  for (const s of sessions.values()) {
    await s.send('Runtime.evaluate', { expression: 'window.__antigravityContextMeterV1?.remove()' }).catch(() => {});
    if (s.scriptId) await s.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }).catch(() => {});
    s.ws.close();
  }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
log('Antigravity context meter 1.7.1 started with model-reported context, progressive estimates, session work time and background tasks');
const timer = setInterval(tick, 1200);
await tick();
