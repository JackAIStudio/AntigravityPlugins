import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

export const validId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function requireId(value) { if (!validId(value)) throw new Error('无效的会话编号'); return value; }

const UNSETTLED_STEP_STATUSES = new Set([1, 2, 8, 9, 11]); // Pending, running, generating, waiting, queued.
const QUEUED_STEP_STATUS = 11;

export function selectForkPoint(rows, requestedIndex, stoppedTurns = [], { liveStatus = 'CASCADE_RUN_STATUS_IDLE' } = {}) {
  if (!rows.length) throw new Error('这条会话还没有可复制的历史。');
  const index = requestedIndex == null ? rows.at(-1).idx : requestedIndex;
  if (!Number.isInteger(index) || index < 0) throw new Error('无法准确定位这条回复。');
  const position = rows.findIndex(r => r.idx === index);
  if (position < 0) throw new Error('这条回复已发生变化，请重新打开后再试。');
  const atTip = position === rows.length - 1;
  if (atTip) {
    if (liveStatus !== 'CASCADE_RUN_STATUS_IDLE') throw new Error('会话正在运行，请等待当前回复结束，或从前面已结束的回合分叉。');
  } else {
    const next = rows[position + 1];
    if (next.step_type !== 14) throw new Error('请选择一个回合的末尾。');
    if (next.status === QUEUED_STEP_STATUS) throw new Error('当前回合仍在运行中，请等待本轮结束后再分叉。');
  }
  const prefix = rows.slice(0, position + 1);
  if (UNSETTLED_STEP_STATUSES.has(rows[position].status)) throw new Error('请等待这条回复完成后再分叉。');
  if (prefix.some(r => !r.has_task && UNSETTLED_STEP_STATUSES.has(r.status))) throw new Error('请等待该回合中的任务完成后再分叉。');
  const userPosition = prefix.findLastIndex(r => r.step_type === 14);
  const hasReply = prefix.slice(userPosition + 1).some(r => r.step_type === 15);
  if (userPosition < 0 || (!hasReply && !stoppedTurns.includes(index))) throw new Error('请等到回复结束或手动停止后再分叉。');
  return { index, turn: prefix.filter(r => r.step_type === 14).length, keptRows: prefix.length, atTip };
}

export class ConversationReader {
  constructor(dataRoot) { this.dataRoot = dataRoot; }
  summaries(ids) {
    const result = {};
    const file = path.join(this.dataRoot, 'conversation_summaries.db');
    if (!fs.existsSync(file)) return result;
    const db = new DatabaseSync(file, { readOnly: true, timeout: 250 });
    try {
      const query = db.prepare('SELECT conversation_id,title,step_count,status,project_id,not_fully_idle,parent_conversation_id,battle_id FROM conversation_summaries WHERE conversation_id=?');
      for (const id of [...new Set(ids)].filter(validId).slice(0, 32)) {
        const r = query.get(id);
        if (r) result[id] = r;
      }
    } finally { db.close(); }
    return result;
  }
  read(id) {
    requireId(id);
    const file = path.join(this.dataRoot, 'conversations', `${id}.db`);
    if (!fs.existsSync(file)) throw new Error('这条会话没有本机数据，暂不支持分叉远程会话。');
    const db = new DatabaseSync(file, { readOnly: true, timeout: 500 });
    try {
      const hasTaskCol = db.prepare("SELECT 1 FROM pragma_table_info('steps') WHERE name='task_details'").get();
      const sql = hasTaskCol
        ? 'SELECT idx,step_type,status,(task_details IS NOT NULL) AS has_task FROM steps ORDER BY idx'
        : 'SELECT idx,step_type,status FROM steps ORDER BY idx';
      return db.prepare(sql).all();
    }
    finally { db.close(); }
  }
  contentDigest(id, endIndex = Number.MAX_SAFE_INTEGER) {
    requireId(id);
    const db = new DatabaseSync(path.join(this.dataRoot, 'conversations', `${id}.db`), { readOnly: true, timeout: 500 });
    const hash = createHash('sha256');
    try {
      for (const row of db.prepare('SELECT idx,step_type,step_payload FROM steps WHERE idx<=? ORDER BY idx').iterate(endIndex)) {
        hash.update(`${row.idx}:${row.step_type}:`); if (row.step_payload) hash.update(row.step_payload); hash.update('\0');
      }
      return hash.digest('hex');
    } finally { db.close(); }
  }
  assertForkable(id, { requireIdle = false } = {}) {
    const summary = this.summaries([id])[id];
    if (!summary) throw new Error('尚未找到会话，请稍后再试。');
    if (summary.parent_conversation_id || summary.battle_id) throw new Error('第一版仅支持普通主会话。');
    if (requireIdle && summary.status !== 'CASCADE_RUN_STATUS_IDLE') {
      throw new Error('会话正在运行，请等待当前回复结束，或从前面已结束的回合分叉。');
    }
    return summary;
  }
  assertIdle(id) { return this.assertForkable(id, { requireIdle: true }); }
}
