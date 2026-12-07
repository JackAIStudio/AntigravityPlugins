import { normalizeModel, normalizeThinkingLevel } from './store.mjs';

const CJK_RE = /[\u4e00-\u9fff]/g;
const LATIN_WORD_RE = /[A-Za-z]{2,}/g;
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export function countCjk(text) {
  if (typeof text !== 'string' || !text) return 0;
  return (text.match(CJK_RE) || []).length;
}

/**
 * Returns true if the title looks empty or auto-generated in English (no Chinese characters).
 * Mixed Chinese + technical English terms like "MCP API 调试" return false (already Chinese).
 */
export function looksLikeEnglishTitle(title) {
  if (typeof title !== 'string') return true;
  const trimmed = title.trim();
  if (!trimmed) return true;
  const cjk = countCjk(trimmed);
  if (cjk >= 2) return false;
  if (cjk === 1 && trimmed.length <= 12) return false;
  const latinWords = (trimmed.match(LATIN_WORD_RE) || []).length;
  return latinWords >= 1 || cjk === 0;
}

export function sanitizeTitle(raw, maxLen = 36) {
  if (typeof raw !== 'string') return '';
  const firstLine = raw
    .split(/\r?\n+/)
    .map(line => line.trim())
    .find(Boolean) || '';

  let text = firstLine
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');

  for (let i = 0; i < 4; i++) {
    const prev = text;
    text = text
      .replace(/^[\s"'`“”‘’《》【】\[\]\-*•·:：]+/, '')
      .replace(/[\s"'`“”‘’《》【】\[\]]+$/, '')
      .replace(/^(?:会话标题|标题|总结|概括|Title)\s*[:：]\s*/i, '')
      .trim();
    if (text === prev) break;
  }

  text = text.replace(/\s{2,}/g, ' ').trim();
  if (!text) return '';
  if (text.length > maxLen) {
    text = text.slice(0, maxLen).trimEnd();
  }
  return text;
}

export function parseTitleResponse(rawText, { defaultShouldUpdate = true } = {}) {
  const clean = typeof rawText === 'string' ? rawText.trim() : '';
  if (!clean) return { shouldUpdate: false, title: '' };

  // Strip optional markdown code fences if a model wraps JSON.
  const unfenced = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === 'object') {
      const title = sanitizeTitle(parsed.title || '');
      const shouldUpdate = typeof parsed.shouldUpdate === 'boolean'
        ? parsed.shouldUpdate
        : defaultShouldUpdate;
      return { shouldUpdate: Boolean(shouldUpdate && title), title };
    }
  } catch {
    // Try extracting embedded JSON object.
    const match = unfenced.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (parsed && typeof parsed === 'object') {
          const title = sanitizeTitle(parsed.title || '');
          const shouldUpdate = typeof parsed.shouldUpdate === 'boolean'
            ? parsed.shouldUpdate
            : defaultShouldUpdate;
          return { shouldUpdate: Boolean(shouldUpdate && title), title };
        }
      } catch {}
    }
  }

  const fallbackTitle = sanitizeTitle(unfenced);
  return {
    shouldUpdate: Boolean(defaultShouldUpdate && fallbackTitle),
    title: fallbackTitle,
  };
}

export function buildTitlePrompt({
  currentTitle = '',
  transcriptText = '',
  totalTurns = 1,
  focusStrategy = 'latest',
  isInitial = false,
  isManual = false,
  evaluateDelta = false,
}) {
  const isLatestFocus = focusStrategy !== 'overall';
  const taskLines = [
    '你是 Antigravity 桌面端左侧边栏的会话标题概括器。',
    isLatestFocus
      ? '请以【最新一轮对话】的用户提问与助手回复为绝对核心，为该会话生成一个精炼、准确的简体中文侧边栏标题。'
      : '请阅读下面的完整会话对话记录，为该会话生成一个精炼、准确的简体中文侧边栏标题。',
    '',
    '硬性要求：',
    '1. 必须使用简体中文，自然保留高辨识度专业英文术语、产品名、技术缩写或代码标识（如 Antigravity、Gemini API、CDP、Keychain、React、Docker、SQLite 等），中英文之间自然留空格。',
    '2. 长度控制在 10–22 个字之间（最多不超过 28 字），单行即可一眼看懂当前最重要的内容。',
    '3. 不要引号、书名号、序号、Markdown 标记，不要“关于…”、“讨论…”、“会话总结：”等套话前缀。',
    '4. 准确反映真实讨论与已完成的最新结果，不要编造未发生的事情。',
  ];

  if (isLatestFocus) {
    taskLines.push(
      '5. 重心与跨话题处理（极其重要）：',
      '   - 若最新一轮已经切换到新问题/新任务（跨度较大），直接按最新一轮的话题命名，果断丢弃过时的早期旧话题，绝不强行拼接大杂烩；',
      '   - 若最新一轮是简短追问或确认（如“改一下”“帮我跑测试”“激活了试试”），结合【前置上下文背景】补全主语（明确是哪个项目/功能），并突出最新一轮刚处理或答复的核心点。',
    );
  } else {
    taskLines.push('5. 综合全篇脉络，同时体现「核心任务/主题」与「当前已推进到的最新阶段」。');
  }

  if (evaluateDelta && !isManual && !isInitial) {
    taskLines.push(
      isLatestFocus
        ? '6. 当前会话已有中文标题。只要最新一轮提出了新问题、新需求、新结论或话题转向，就输出 {"shouldUpdate": true, "title": "新标题"}；仅当最新一轮只是纯寒暄/无实质进展（如“好的”“谢谢”）且旧标题仍完全贴切时，输出 {"shouldUpdate": false, "title": "保持当前标题"}。'
        : '6. 当前会话已经有中文标题。请判断相比当前标题，最新几轮对话是否产生了实质性的主题转向、新决策或新阶段推进：若有明显推进输出 {"shouldUpdate": true, "title": "新标题"}；若仍在同一主题内做细微跟进、旧标题依然准确，输出 {"shouldUpdate": false, "title": "保持当前标题"}。',
    );
  } else {
    taskLines.push('6. 严格输出 JSON：{"shouldUpdate": true, "title": "你的简体中文标题"}');
  }

  taskLines.push(
    '',
    `当前侧边栏标题：${currentTitle || '（空）'}`,
    `当前总轮次数：${totalTurns}`,
    '',
    '对话记录：',
    transcriptText,
  );

  return taskLines.join('\n');
}

function shouldAttachThinking(model) {
  return !/^gemini-1\.|^gemini-2\.0-/i.test(model);
}

export function formatApiError(status, rawMessage = '') {
  const msg = String(rawMessage || '');
  if (status === 402 || /prepayment|credits are depleted|billing/i.test(msg)) {
    return 'Gemini API 账户预付余额不足（HTTP 402），请在 Google AI Studio 结算页确认余额已激活。';
  }
  if (status === 401 || status === 403 || /api key|permission|unauthenticated/i.test(msg)) {
    return 'Gemini API Key 无效或无权限（HTTP 401/403），请检查钥匙串中的密钥。';
  }
  if (status === 404 || /not found/i.test(msg)) {
    return '所选 Gemini 模型不可用（HTTP 404），请在设置页切换其他模型。';
  }
  if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
    return 'Gemini API 触发速率或额度限制（HTTP 429），请稍后再试。';
  }
  return msg ? `Gemini API 请求失败（HTTP ${status}）：${msg.slice(0, 120)}` : `Gemini API 请求失败（HTTP ${status}）。`;
}

async function callGenerateContent({
  apiKey,
  model,
  thinkingLevel,
  prompt,
  maxOutputTokens = 16384,
  jsonMode = true,
  timeoutMs = 55000,
  fetcher = fetch,
}) {
  const cleanModel = normalizeModel(model);
  const cleanLevel = normalizeThinkingLevel(thinkingLevel);

  const attempt = async (withThinking) => {
    const generationConfig = {
      temperature: 0.2,
      maxOutputTokens,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      ...(withThinking ? { thinkingConfig: { thinkingLevel: cleanLevel } } : {}),
    };
    const res = await fetcher(`${GEMINI_API_BASE}/${encodeURIComponent(cleanModel)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { res, json };
  };

  const t0 = Date.now();
  const useThinking = shouldAttachThinking(cleanModel);
  let { res, json } = await attempt(useThinking);

  // Gracefully retry once without thinkingConfig if a custom/legacy model rejects thinkingLevel.
  if (
    useThinking
    && res.status === 400
    && /thinking/i.test(json?.error?.message || '')
  ) {
    ({ res, json } = await attempt(false));
  }

  const elapsedMs = Date.now() - t0;
  if (!res.ok) {
    const err = new Error(formatApiError(res.status, json?.error?.message));
    err.status = res.status;
    throw err;
  }

  const candidate = json?.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const text = parts
    .filter(p => !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('')
    .trim();

  if (!text && candidate?.finishReason === 'MAX_TOKENS') {
    throw new Error('模型思考内容超出输出上限，请调低思考深度或重试。');
  }

  return {
    text,
    elapsedMs,
    model: cleanModel,
    thinkingLevel: cleanLevel,
    usage: json?.usageMetadata || null,
  };
}

export async function generateChineseTitle({
  apiKey,
  model,
  thinkingLevel,
  focusStrategy = 'latest',
  currentTitle,
  transcriptText,
  totalTurns,
  isInitial = false,
  isManual = false,
  evaluateDelta = false,
  timeoutMs = 55000,
  fetcher = fetch,
}) {
  if (!apiKey) throw new Error('尚未配置 Gemini API Key，请在 Settings -> General 中保存密钥。');
  if (!transcriptText || !transcriptText.trim()) throw new Error('该会话尚无可供总结的对话文本。');

  const prompt = buildTitlePrompt({
    currentTitle,
    transcriptText,
    totalTurns,
    focusStrategy,
    isInitial,
    isManual,
    evaluateDelta,
  });

  const response = await callGenerateContent({
    apiKey,
    model,
    thinkingLevel,
    prompt,
    maxOutputTokens: 16384,
    jsonMode: true,
    timeoutMs,
    fetcher,
  });

  const parsed = parseTitleResponse(response.text, { defaultShouldUpdate: !evaluateDelta || isManual || isInitial });
  if (parsed.shouldUpdate && !parsed.title) {
    throw new Error('模型未返回有效标题，请重试。');
  }
  return {
    shouldUpdate: parsed.shouldUpdate,
    title: parsed.title,
    elapsedMs: response.elapsedMs,
    model: response.model,
    thinkingLevel: response.thinkingLevel,
    thoughtsTokens: response.usage?.thoughtsTokenCount ?? 0,
  };
}

export async function testGeminiConnection({
  apiKey,
  model,
  thinkingLevel,
  fetcher = fetch,
}) {
  if (!apiKey) throw new Error('尚未配置 Gemini API Key，请先在下方输入并保存至钥匙串。');
  const response = await callGenerateContent({
    apiKey,
    model,
    thinkingLevel,
    prompt: '为下面单句生成 8–16 字简体中文标题，只输出 JSON {"title":"..."}：\n测试 Antigravity 中文标题插件连通性。',
    maxOutputTokens: 16384,
    jsonMode: true,
    timeoutMs: 55000,
    fetcher,
  });
  const parsed = parseTitleResponse(response.text, { defaultShouldUpdate: true });
  return {
    ok: true,
    model: response.model,
    thinkingLevel: response.thinkingLevel,
    elapsedMs: response.elapsedMs,
    sampleTitle: parsed.title || '连接测试成功',
    thoughtsTokens: response.usage?.thoughtsTokenCount ?? 0,
  };
}
