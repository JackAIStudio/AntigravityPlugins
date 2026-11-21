import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { discoverHubs, installedVersion, isSupported } from './connection.mjs';
import { ConversationReader, validId } from './messages.mjs';
import { ForkService, Journal } from './fork.mjs';

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = path.join(os.homedir(), '.gemini/antigravity');
const appSupport = path.join(os.homedir(), 'Library/Application Support/Antigravity');
const support = path.join(os.homedir(), 'Library/Application Support/Antigravity Fork');
const source = fs.readFileSync(path.join(sourceDir, 'client.js'), 'utf8');
const reader = new ConversationReader(dataRoot), journal = new Journal(path.join(support, 'operations.json'));
const service = new ForkService({ reader, journal }), sessions = new Map();
const BINDING = '__antigravityForkRequestV1', CLIENT = 'window.__antigravityForkV1';
const log = text => console.log(`${new Date().toISOString()} ${text}`);
let ticking = false, stopped = false;

async function attach(target, hub) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const session = { ws, hub, origin: new URL(target.url).origin, seq: 0, pending: new Map(), contexts: new Set(), busy: false, scriptId: null };
  session.send = (method, params = {}) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error('Disconnected'));
    const id = ++session.seq;
    const timer = setTimeout(() => { session.pending.delete(id); reject(new Error('CDP timeout')); }, 4000);
    session.pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', event => {
    try {
      const msg = JSON.parse(event.data), pending = session.pending.get(msg.id);
      if (pending) { clearTimeout(pending.timer); session.pending.delete(msg.id); msg.error ? pending.reject(new Error('Client protocol error')) : pending.resolve(msg.result); }
      if (msg.method === 'Runtime.executionContextCreated') {
        const c = msg.params.context;
        if (c.origin === session.origin && c.auxData?.isDefault) session.contexts.add(c.id);
      }
      if (msg.method === 'Runtime.executionContextDestroyed') session.contexts.delete(msg.params.executionContextId);
      if (msg.method === 'Runtime.executionContextsCleared') session.contexts.clear();
      if (msg.method === 'Runtime.bindingCalled' && msg.params.name === BINDING && session.contexts.has(msg.params.executionContextId) && validId(msg.params.payload)) void handleRequest(session, msg.params.payload, msg.params.executionContextId);
    } catch { /* Never log protocol payloads, prompts, or connection tokens. */ }
  });
  ws.addEventListener('close', () => {
    for (const p of session.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Disconnected')); }
    session.pending.clear(); if (sessions.get(target.id) === session) sessions.delete(target.id);
  });
  ws.addEventListener('error', () => {});
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error('Connection timeout')); }, 3500);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Connection failed')); }, { once: true });
  });
  try {
    await session.send('Runtime.enable'); await session.send('Page.enable');
    await session.send('Runtime.addBinding', { name: BINDING });
    const guardedSource = `if(location.origin===${JSON.stringify(session.origin)}){${source}\n}`;
    session.scriptId = (await session.send('Page.addScriptToEvaluateOnNewDocument', { source: guardedSource })).identifier;
    await session.send('Runtime.evaluate', { expression: guardedSource });
    sessions.set(target.id, session); log('Attached conversation fork controls'); return session;
  } catch (error) { ws.close(); throw error; }
}

async function handleRequest(session, requestId, contextId) {
  let result;
  try {
    const version = installedVersion();
    if (!isSupported(version)) throw new Error(`当前 Antigravity 版本（${version || '未知'}）低于 2.32.0，暂不支持分叉。`);
    const read = await session.send('Runtime.evaluate', { expression: `${CLIENT}?.takeRequest(${JSON.stringify(requestId)})`, returnByValue: true, contextId });
    const request = read.result?.value;
    if (!request || request.requestId !== requestId) return;
    result = await service.fork(session.hub, request);
    log(`Fork completed${result.warnings.length ? ' with verification warnings' : ''}`);
  } catch (error) { result = { error: error.message || '创建分支失败，请稍后再试。' }; log('Fork did not complete normally; details shown in app'); }
  await session.send('Runtime.evaluate', { expression: `${CLIENT}?.complete(${JSON.stringify(requestId)},${JSON.stringify(result)})`, contextId }).catch(() => {});
}

async function update(session, version) {
  if (session.busy) return; session.busy = true;
  try {
    const r = await session.send('Runtime.evaluate', { expression: `${CLIENT}?.inspect()`, returnByValue: true });
    const view = r.result?.value;
    if (!view) { await session.send('Runtime.evaluate', { expression: source }); return; }
    const ids = (view.ids || []).filter(validId);
    if (validId(view.activeId)) ids.push(view.activeId);
    const payload = { supported: isSupported(version), message: isSupported(version) ? '' : `当前版本 ${version || '未知'} 低于 2.32.0，暂不支持分叉。`, summaries: reader.summaries(ids), origins: {} };
    for (const id of ids) {
      const origin = journal.origin(id);
      if (origin) payload.origins[id] = { sourceId: origin.sourceId, endIndex: origin.endIndex, turn: origin.turn };
    }
    await session.send('Runtime.evaluate', { expression: `${CLIENT}?.update(${JSON.stringify(payload)})` });
    for (const request of (view.pending || []).slice(0, 32)) {
      const recovered = service.recover(request);
      if (recovered) await session.send('Runtime.evaluate', { expression: `${CLIENT}?.complete(${JSON.stringify(request.requestId)},${JSON.stringify(recovered)})` });
    }
  } catch {} finally { session.busy = false; }
}

async function tick() {
  if (ticking || stopped) return; ticking = true;
  try {
    const hubs = discoverHubs(dataRoot); if (!hubs.length) return;
    const port = Number(fs.readFileSync(path.join(appSupport, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return;
    const targets = (await r.json()).filter(t => {
      try { const u = new URL(t.url); return t.type === 'page' && ['127.0.0.1', 'localhost'].includes(u.hostname) && hubs.some(h => [String(h.httpPort), String(h.httpsPort)].includes(u.port)); } catch { return false; }
    });
    const ids = new Set(targets.map(t => t.id));
    for (const [id, s] of sessions) if (!ids.has(id)) { s.ws.close(); sessions.delete(id); }
    const version = installedVersion();
    for (const target of targets) {
      const port = new URL(target.url).port, hub = hubs.find(h => [String(h.httpPort), String(h.httpsPort)].includes(port));
      let session = sessions.get(target.id);
      if (session && session.hub.pid !== hub.pid) { session.ws.close(); sessions.delete(target.id); session = null; }
      session ||= await attach(target, hub); await update(session, version);
    }
  } catch {} finally { ticking = false; }
}
async function shutdown() {
  if (stopped) return; stopped = true; clearInterval(timer);
  // In-flight forks are journaled; give their response a chance to be recorded before disconnecting.
  await Promise.race([Promise.allSettled([...service.active.values()].map(v => v.promise)), new Promise(r => setTimeout(r, 48000))]);
  for (const s of sessions.values()) {
    await s.send('Runtime.evaluate', { expression: `${CLIENT}?.remove()` }).catch(() => {});
    if (s.scriptId) await s.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }).catch(() => {});
    await s.send('Runtime.removeBinding', { name: BINDING }).catch(() => {}); s.ws.close();
  }
  process.exit(0);
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
log('Antigravity Fork 1.0.4 started; native conversation RPC, local only');
const timer = setInterval(tick, 1500); await tick();
