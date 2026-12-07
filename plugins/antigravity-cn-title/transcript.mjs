import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extractStepText } from './proto.mjs';
import { isValidUuid } from './store.mjs';

function cleanSnippet(text, maxLen) {
  if (!text) return '';
  const collapsed = String(text)
    .replace(/```[\s\S]*?```/g, ' [代码块] ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function summarizeAssistantReply(chunks, maxLen) {
  const nonEmpty = chunks.map(c => c.trim()).filter(Boolean);
  if (!nonEmpty.length) return '';
  // Prefer the final visible answer of the turn (most conclusive), with a brief head if very long.
  const finalText = nonEmpty.at(-1);
  if (finalText.length <= maxLen) return cleanSnippet(finalText, maxLen);
  const headLen = Math.floor(maxLen * 0.55);
  const tailLen = Math.max(0, maxLen - headLen - 6);
  const head = cleanSnippet(finalText.slice(0, headLen + 80), headLen);
  const tail = cleanSnippet(finalText.slice(-Math.max(tailLen + 80, 120)), tailLen);
  return `${head} …… ${tail}`;
}

export function groupRowsIntoTurns(rows) {
  const turns = [];
  let current = null;

  for (const row of rows || []) {
    if (row.step_type === 14) {
      const userText = extractStepText(14, row.step_payload);
      current = {
        turn: turns.length + 1,
        userIdx: row.idx,
        user: userText,
        assistantParts: [],
        assistant: '',
      };
      turns.push(current);
    } else if (row.step_type === 15 && current) {
      const replyText = extractStepText(15, row.step_payload);
      if (replyText) {
        current.assistantParts.push(replyText);
        current.assistant = current.assistantParts.at(-1);
      }
    }
  }

  const total = turns.length;
  return turns.map(({ turn, userIdx, user, assistantParts }, idx) => ({
    turn,
    userIdx,
    user: user.trim(),
    assistant: summarizeAssistantReply(assistantParts, idx === total - 1 ? 1800 : 700),
  }));
}

export function formatTranscriptForPrompt(turns, { maxChars = 7200, focusStrategy = 'latest' } = {}) {
  if (!Array.isArray(turns) || !turns.length) return '';
  const blocks = [];

  if (focusStrategy === 'latest') {
    const latest = turns.at(-1);
    const prior = turns.slice(0, -1);

    if (prior.length) {
      const bgLines = [];
      if (prior.length > 4) {
        const first = prior[0];
        bgLines.push(`- [第 ${first.turn} 轮 · 最初话题] 用户：${cleanSnippet(first.user, 140) || '（无文本输入）'}`);
      }
      const recentPrior = prior.slice(-4);
      for (const t of recentPrior) {
        const u = cleanSnippet(t.user, 220) || '（无文本输入）';
        const a = cleanSnippet(t.assistant, 240);
        bgLines.push(`- [第 ${t.turn} 轮] 用户：${u}${a ? ` ｜ 助手：${a}` : ''}`);
      }
      blocks.push(`【前置上下文背景（仅用于消歧和补全指代，切勿喧宾夺主）】\n${bgLines.join('\n')}`);
    }

    const latestUser = cleanSnippet(latest.user, 1500) || '（无文本输入）';
    const latestAssistant = cleanSnippet(latest.assistant, 1800);
    blocks.push(
      `【最新一轮对话（第 ${latest.turn} 轮 · 核心概括焦点）】\n用户：${latestUser}${latestAssistant ? `\n助手：${latestAssistant}` : ''}`,
    );

    const joined = blocks.join('\n\n');
    if (joined.length <= maxChars) return joined;
    return `${joined.slice(0, maxChars - 1).trimEnd()}…`;
  }

  if (turns.length <= 8) {
    for (const t of turns) {
      const u = cleanSnippet(t.user, 520) || '（无文本输入）';
      const a = cleanSnippet(t.assistant, 560);
      blocks.push(`[第 ${t.turn} 轮]\n用户：${u}${a ? `\n助手：${a}` : ''}`);
    }
  } else {
    const head = turns.slice(0, 2);
    const middle = turns.slice(2, -5);
    const tail = turns.slice(-5);

    for (const t of head) {
      const u = cleanSnippet(t.user, 420) || '（无文本输入）';
      const a = cleanSnippet(t.assistant, 420);
      blocks.push(`[第 ${t.turn} 轮 · 开篇目标]\n用户：${u}${a ? `\n助手：${a}` : ''}`);
    }

    if (middle.length) {
      const middleLines = middle.slice(-12).map(t => {
        const u = cleanSnippet(t.user, 90) || '（继续推进）';
        return `- 第 ${t.turn} 轮：${u}`;
      });
      const omitted = middle.length > 12 ? `（前 ${middle.length - 12} 轮已略）\n` : '';
      blocks.push(`[中间推进脉络]\n${omitted}${middleLines.join('\n')}`);
    }

    for (const t of tail) {
      const u = cleanSnippet(t.user, 480) || '（无文本输入）';
      const a = cleanSnippet(t.assistant, 520);
      blocks.push(`[第 ${t.turn} 轮 · 最新进展]\n用户：${u}${a ? `\n助手：${a}` : ''}`);
    }
  }

  const joined = blocks.join('\n\n');
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars - 1).trimEnd()}…`;
}

export class ConversationReader {
  constructor(dataRoot) {
    this.dataRoot = dataRoot;
  }

  summariesFile() {
    return path.join(this.dataRoot, 'conversation_summaries.db');
  }

  conversationFile(cid) {
    return path.join(this.dataRoot, 'conversations', `${cid}.db`);
  }

  listRecentSummaries(limit = 80) {
    const file = this.summariesFile();
    if (!fs.existsSync(file)) return [];
    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 80));
    const db = new DatabaseSync(file, { readOnly: true, timeout: 300 });
    try {
      return db.prepare(`
        SELECT conversation_id, title, preview, step_count, status, project_id,
               last_modified_time, last_user_input_step_index, not_fully_idle,
               parent_conversation_id, battle_id, killed
        FROM conversation_summaries
        WHERE parent_conversation_id = '' AND battle_id = '' AND killed = 0
        ORDER BY last_modified_time DESC
        LIMIT ?
      `).all(safeLimit);
    } finally {
      db.close();
    }
  }

  getSummary(cid) {
    if (!isValidUuid(cid)) return null;
    const file = this.summariesFile();
    if (!fs.existsSync(file)) return null;
    const db = new DatabaseSync(file, { readOnly: true, timeout: 300 });
    try {
      return db.prepare(`
        SELECT conversation_id, title, preview, step_count, status, project_id,
               last_modified_time, last_user_input_step_index, not_fully_idle,
               parent_conversation_id, battle_id, killed
        FROM conversation_summaries
        WHERE conversation_id = ?
      `).get(cid) || null;
    } finally {
      db.close();
    }
  }

  readTurns(cid) {
    if (!isValidUuid(cid)) throw new Error('无效的会话编号');
    const file = this.conversationFile(cid);
    if (!fs.existsSync(file)) {
      throw new Error('找不到该会话的本机记录（暂不支持远程无本机数据库的会话）');
    }
    const db = new DatabaseSync(file, { readOnly: true, timeout: 500 });
    try {
      const rows = db.prepare(
        'SELECT idx, step_type, status, step_payload FROM steps WHERE step_type IN (14, 15) ORDER BY idx',
      ).all();
      return groupRowsIntoTurns(rows);
    } finally {
      db.close();
    }
  }
}
