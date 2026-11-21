import fs from 'node:fs';
import path from 'node:path';

export const SERVICE = '/exa.language_server_pb.LanguageServerService/';
const METHODS = new Set(['GetCascadeTrajectory', 'ForkConversation', 'StartCascade', 'UpdateConversationAnnotations', 'DeleteCascadeTrajectory']);
const SUBAGENT_FORK_ERROR = /^internal: failed to create forked conversation: forking is not supported for conversations that have invoked subagents(?: \(error ID: [0-9a-f]+\))?$/i;
export function discoverHubs(dataRoot) {
  const dir = path.join(dataRoot, 'daemon');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => /^hub_\d+\.json$/.test(n)).flatMap(n => {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (!Number.isInteger(h.pid) || h.pid < 1 || !Number.isInteger(h.httpPort) || h.httpPort < 1 || h.httpPort > 65535 || typeof h.csrfToken !== 'string' || !h.csrfToken) return [];
      process.kill(h.pid, 0);
      return [h];
    } catch { return []; }
  });
}

export function installedVersion(app = '/Applications/Antigravity.app') {
  try {
    const xml = fs.readFileSync(path.join(app, 'Contents/Info.plist'), 'utf8');
    return xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1] || '';
  } catch { return ''; }
}
export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export function isSupported(version) {
  const match = typeof version === 'string' && version.trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!match) return false;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== MIN_SUPPORTED_VERSION[i]) return parts[i] > MIN_SUPPORTED_VERSION[i];
  }
  return true;
}

export class RpcError extends Error {
  constructor(message, { uncertain = false, code = '', reason = '' } = {}) {
    super(message); this.name = 'RpcError'; this.uncertain = uncertain; this.code = code; this.reason = reason;
  }
}
export async function rpc(hub, method, body, { timeoutMs = 45000, fetcher = fetch } = {}) {
  if (!METHODS.has(method)) throw new Error('不允许的接口');
  const createsConversation = method === 'ForkConversation' || method === 'StartCascade';
  let response;
  try {
    response = await fetcher(`http://127.0.0.1:${hub.httpPort}${SERVICE}${method}`, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'X-Codeium-Csrf-Token': hub.csrfToken },
    });
  } catch {
    throw new RpcError(createsConversation ? '连接中断，创建结果尚未确认。请先检查会话列表，避免重复创建。' : '无法连接 Antigravity，请稍后再试。', { uncertain: createsConversation });
  }
  let result;
  try { result = await response.json(); }
  catch { throw new RpcError('客户端返回了无法识别的结果，请检查会话列表。', { uncertain: createsConversation }); }
  if (!response.ok) {
    const code = result?.code || '';
    if (method === 'ForkConversation' && response.status === 500 && code === 'internal' && SUBAGENT_FORK_ERROR.test(result.message)) {
      throw new RpcError('原生分叉暂不支持调用过子代理的会话。', { code, reason: 'subagents' });
    }
    const messages = {
      unimplemented: '当前客户端未开放分叉接口。',
      unauthenticated: '本机连接已失效，请重新打开 Antigravity。',
      permission_denied: '客户端未允许本次分叉。',
      failed_precondition: '当前会话暂时不能分叉，请等待所有任务完成。',
      not_found: '客户端找不到这条会话，请重新打开后再试。',
      invalid_argument: '客户端不接受这个分叉位置，请重新打开这条回复。',
    };
    throw new RpcError(messages[code] || `分叉接口暂时失败（${response.status}）。请检查会话列表。`, { code, uncertain: createsConversation && response.status >= 500 });
  }
  return result;
}
