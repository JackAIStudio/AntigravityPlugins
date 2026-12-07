import { formatTranscriptForPrompt } from './transcript.mjs';
import { generateChineseTitle, looksLikeEnglishTitle, testGeminiConnection } from './gemini.mjs';
import { isValidUuid } from './store.mjs';

const SERVICE_PATH = '/exa.language_server_pb.LanguageServerService/';
const INITIAL_SETTLE_MS = 2500;
const RACE_PROTECT_MS = 20000;
const AUTO_ERROR_BACKOFF_MS = 60000;
const MAX_AUTO_CONCURRENCY = 2;

export async function updateConversationTitleRpc(hub, cid, title, { timeoutMs = 12000, fetcher = fetch } = {}) {
  if (!hub?.httpPort || !hub?.csrfToken) throw new Error('尚未连接到 Antigravity 本机服务');
  if (!isValidUuid(cid)) throw new Error('无效的会话编号');
  const clean = typeof title === 'string' ? title.trim() : '';
  if (!clean) throw new Error('标题不能为空');

  const res = await fetcher(`http://127.0.0.1:${hub.httpPort}${SERVICE_PATH}UpdateConversationAnnotations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'X-Codeium-Csrf-Token': hub.csrfToken,
    },
    body: JSON.stringify({
      cascadeIds: [cid],
      annotations: { title: clean },
      mergeAnnotations: true,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.message || ''; } catch {}
    throw new Error(detail ? `写回标题失败（HTTP ${res.status}）：${detail}` : `写回标题失败（HTTP ${res.status}）`);
  }
  return { ok: true, title: clean };
}

export class TitleEngine {
  constructor({
    reader,
    configStore,
    stateStore,
    keychain,
    updateTitle = updateConversationTitleRpc,
    generateTitle = generateChineseTitle,
    testConnection = testGeminiConnection,
    onStateChange = () => {},
    log = () => {},
  }) {
    this.reader = reader;
    this.configStore = configStore;
    this.stateStore = stateStore;
    this.keychain = keychain;
    this.updateTitle = updateTitle;
    this.generateTitle = generateTitle;
    this.testConnection = testConnection;
    this.onStateChange = onStateChange;
    this.log = log;

    this.initialized = false;
    this.observed = new Map(); // cid -> { status, stepCount, title }
    this.pendingAuto = new Map(); // cid -> { readyAt, reason }
    this.inFlight = new Set(); // cid currently summarizing
    this.autoInFlight = 0;
    this.backoffUntil = new Map(); // cid -> timestamp
    this.raceRewritten = new Set(); // cid already restored once after native overwrite
  }

  busyIds() {
    return [...this.inFlight];
  }

  detectUserRename(cid, currentTitle, now = Date.now()) {
    const rec = this.stateStore.get(cid);
    if (!rec || !rec.lastWrittenTitle || rec.locked) return { userEdited: false, raceOverwrite: false };
    const live = (currentTitle || '').trim();
    if (!live || live === rec.lastWrittenTitle) return { userEdited: false, raceOverwrite: false };

    // Within 20s of an initial write, native English title generator can arrive late and clobber our Chinese title.
    const withinRaceWindow = rec.lastSummarizedTurns <= 1
      && rec.lastWrittenAt > 0
      && now - rec.lastWrittenAt <= RACE_PROTECT_MS
      && looksLikeEnglishTitle(live)
      && !this.raceRewritten.has(cid);

    if (withinRaceWindow) {
      return { userEdited: false, raceOverwrite: true, restoreTitle: rec.lastWrittenTitle };
    }

    this.stateStore.setLocked(cid, true, 'user-edited', now);
    this.pendingAuto.delete(cid);
    this.log(`Detected manual rename on ${cid.slice(0, 8)}… -> auto-locked`);
    this.onStateChange();
    return { userEdited: true, raceOverwrite: false };
  }

  async pollAuto(hub, now = Date.now()) {
    if (!hub) return;
    let rows;
    try {
      rows = this.reader.listRecentSummaries(80);
    } catch {
      return;
    }

    // First poll establishes baseline so historical English conversations are never bulk-rewritten automatically.
    if (!this.initialized) {
      for (const r of rows) {
        this.observed.set(r.conversation_id, {
          status: r.status || '',
          stepCount: Number(r.step_count) || 0,
          title: (r.title || '').trim(),
        });
      }
      this.initialized = true;
      return;
    }

    const config = this.configStore.config;
    const autoEnabled = config.mode === 'auto' || config.mode === 'first-only';

    for (const r of rows) {
      const cid = r.conversation_id;
      const status = r.status || '';
      const stepCount = Number(r.step_count) || 0;
      const title = (r.title || '').trim();
      const prev = this.observed.get(cid);
      this.observed.set(cid, { status, stepCount, title });

      if (this.inFlight.has(cid)) continue;

      const renameCheck = this.detectUserRename(cid, title, now);
      if (renameCheck.raceOverwrite && renameCheck.restoreTitle) {
        this.raceRewritten.add(cid);
        void this.updateTitle(hub, cid, renameCheck.restoreTitle).catch(() => {});
        continue;
      }
      if (renameCheck.userEdited) continue;

      if (!autoEnabled) continue;

      const isIdle = status === 'CASCADE_RUN_STATUS_IDLE' && !r.not_fully_idle;
      if (!isIdle) {
        this.pendingAuto.delete(cid);
        continue;
      }

      const rec = this.stateStore.get(cid);
      if (rec?.locked) continue;

      const becameIdle = Boolean(prev && prev.status && prev.status !== 'CASCADE_RUN_STATUS_IDLE');
      const grewSteps = Boolean(prev && stepCount > prev.stepCount);
      const isNewSession = !prev && stepCount > 0;

      if (becameIdle || grewSteps || isNewSession) {
        const settleDelay = (!rec || rec.lastSummarizedTurns === 0) ? INITIAL_SETTLE_MS : 600;
        const existing = this.pendingAuto.get(cid);
        if (!existing) {
          this.pendingAuto.set(cid, { readyAt: now + settleDelay });
        }
      }
    }

    if (!autoEnabled) return;
    const apiKey = this.keychain.getKey();
    if (!apiKey) return;

    for (const [cid, pending] of this.pendingAuto.entries()) {
      if (this.autoInFlight >= MAX_AUTO_CONCURRENCY) break;
      if (now < pending.readyAt) continue;
      if (this.inFlight.has(cid)) continue;
      if ((this.backoffUntil.get(cid) || 0) > now) continue;

      this.pendingAuto.delete(cid);
      void this.runAutoForConversation(hub, cid, now);
    }
  }

  async runAutoForConversation(hub, cid, now = Date.now()) {
    if (this.inFlight.has(cid)) return;
    const config = this.configStore.config;
    if (config.mode === 'manual') return;

    const summary = this.reader.getSummary(cid);
    if (!summary || summary.status !== 'CASCADE_RUN_STATUS_IDLE' || summary.not_fully_idle) return;
    if (summary.parent_conversation_id || summary.battle_id || summary.killed) return;

    const currentTitle = (summary.title || '').trim();
    const renameCheck = this.detectUserRename(cid, currentTitle, now);
    if (renameCheck.userEdited) return;

    const rec = this.stateStore.get(cid);
    if (rec?.locked) return;

    let turns;
    try {
      turns = this.reader.readTurns(cid);
    } catch {
      return;
    }
    const totalTurns = turns.length;
    if (totalTurns < 1) return;

    const hasAssistantReply = turns.some(t => Boolean(t.assistant));
    if (!hasAssistantReply && totalTurns === 1) return;

    const isEnglish = looksLikeEnglishTitle(currentTitle);
    const hasWrittenBefore = Boolean(rec?.lastWrittenTitle);
    const prevTurns = rec?.lastSummarizedTurns || 0;
    const turnsDelta = totalTurns - prevTurns;

    // Decide whether auto-summarization should run right now.
    let shouldTrigger = false;
    let isInitial = false;
    let evaluateDelta = false;

    if (!hasWrittenBefore && isEnglish) {
      // First Chinese conversion for a newly active conversation with English/empty default title.
      shouldTrigger = true;
      isInitial = true;
    } else if (config.mode === 'auto' && turnsDelta >= config.updateEveryTurns) {
      // Milestone progress evaluation.
      shouldTrigger = true;
      evaluateDelta = !isEnglish;
    }

    if (!shouldTrigger) return;

    this.inFlight.add(cid);
    this.autoInFlight += 1;
    this.onStateChange();

    try {
      const apiKey = this.keychain.getKey();
      if (!apiKey) return;

      const transcriptText = formatTranscriptForPrompt(turns, { focusStrategy: config.focusStrategy });
      const result = await this.generateTitle({
        apiKey,
        model: config.model,
        thinkingLevel: config.thinkingLevel,
        focusStrategy: config.focusStrategy,
        currentTitle,
        transcriptText,
        totalTurns,
        isInitial,
        isManual: false,
        evaluateDelta,
      });

      // Re-verify before writing in case the user manually renamed while LLM was running.
      const latestSummary = this.reader.getSummary(cid);
      const latestTitle = (latestSummary?.title || '').trim();
      const latestRec = this.stateStore.get(cid);
      if (latestRec?.locked) return;
      if (latestTitle && currentTitle && latestTitle !== currentTitle) {
        if (hasWrittenBefore || !looksLikeEnglishTitle(latestTitle)) {
          this.stateStore.setLocked(cid, true, 'user-edited', Date.now());
          return;
        }
      }

      if (result.shouldUpdate && result.title && result.title !== latestTitle) {
        await this.updateTitle(hub, cid, result.title);
        const ts = Date.now();
        this.raceRewritten.delete(cid);
        this.stateStore.put(cid, {
          lastWrittenTitle: result.title,
          lastWrittenAt: ts,
          lastSummarizedTurns: totalTurns,
          lastSummarizedStepCount: Number(latestSummary?.step_count ?? summary.step_count) || 0,
          lastModel: result.model,
          lastError: '',
        }, ts);
        this.observed.set(cid, {
          status: latestSummary?.status || summary.status || '',
          stepCount: Number(latestSummary?.step_count ?? summary.step_count) || 0,
          title: result.title,
        });
        this.log(`Auto-titled ${cid.slice(0, 8)}… (${result.model}/${result.thinkingLevel}, ${result.elapsedMs}ms)`);
      } else {
        // Model decided current title is still accurate; advance checkpoint so we don't re-ask every tick.
        this.stateStore.put(cid, {
          lastSummarizedTurns: totalTurns,
          lastSummarizedStepCount: Number(latestSummary?.step_count ?? summary.step_count) || 0,
          lastModel: result.model,
          lastError: '',
        }, Date.now());
      }
      this.backoffUntil.delete(cid);
    } catch (error) {
      this.backoffUntil.set(cid, Date.now() + AUTO_ERROR_BACKOFF_MS);
      this.stateStore.put(cid, { lastError: error?.message || '自动更新失败' }, Date.now());
      this.log(`Auto-title failed for ${cid.slice(0, 8)}…: ${error?.message || 'unknown error'}`);
    } finally {
      this.inFlight.delete(cid);
      this.autoInFlight = Math.max(0, this.autoInFlight - 1);
      this.onStateChange();
    }
  }

  async summarizeManual(hub, cid) {
    if (!isValidUuid(cid)) throw new Error('无效的会话编号');
    if (this.inFlight.has(cid)) throw new Error('这条会话正在生成中文标题，请稍候。');

    const apiKey = this.keychain.getKey();
    if (!apiKey) throw new Error('尚未配置 Gemini API Key，请先在 Settings -> General 中保存。');

    const summary = this.reader.getSummary(cid);
    if (!summary) throw new Error('找不到这条会话，请重新打开后再试。');
    if (summary.parent_conversation_id || summary.battle_id) {
      throw new Error('暂不支持为子代理会话生成标题。');
    }

    const turns = this.reader.readTurns(cid);
    if (!turns.length) throw new Error('这条会话还没有对话内容，请先发送一条消息。');

    const config = this.configStore.config;
    const currentTitle = (summary.title || '').trim();
    const transcriptText = formatTranscriptForPrompt(turns, { focusStrategy: config.focusStrategy });

    this.inFlight.add(cid);
    this.pendingAuto.delete(cid);
    this.onStateChange();

    try {
      const result = await this.generateTitle({
        apiKey,
        model: config.model,
        thinkingLevel: config.thinkingLevel,
        focusStrategy: config.focusStrategy,
        currentTitle,
        transcriptText,
        totalTurns: turns.length,
        isInitial: looksLikeEnglishTitle(currentTitle),
        isManual: true,
        evaluateDelta: false,
      });

      if (!result.title) throw new Error('模型未生成有效标题，请重试。');
      await this.updateTitle(hub, cid, result.title);

      const ts = Date.now();
      const latestSummary = this.reader.getSummary(cid);
      const prevRec = this.stateStore.get(cid);
      this.raceRewritten.delete(cid);
      this.stateStore.put(cid, {
        lastWrittenTitle: result.title,
        lastWrittenAt: ts,
        lastSummarizedTurns: turns.length,
        lastSummarizedStepCount: Number(latestSummary?.step_count ?? summary.step_count) || 0,
        // Preserve explicit manual-lock, but clear stale user-edited auto-lock since user explicitly requested AI title.
        locked: prevRec?.lockedReason === 'manual-lock' ? Boolean(prevRec.locked) : false,
        lockedReason: prevRec?.lockedReason === 'manual-lock' && prevRec.locked ? 'manual-lock' : '',
        lastModel: result.model,
        lastError: '',
      }, ts);
      this.observed.set(cid, {
        status: latestSummary?.status || summary.status || '',
        stepCount: Number(latestSummary?.step_count ?? summary.step_count) || 0,
        title: result.title,
      });
      this.backoffUntil.delete(cid);
      this.log(`Manual-titled ${cid.slice(0, 8)}… (${result.model}/${result.thinkingLevel}, ${result.elapsedMs}ms)`);

      return {
        ok: true,
        action: 'summarize',
        cascadeId: cid,
        title: result.title,
        previousTitle: currentTitle,
        model: result.model,
        thinkingLevel: result.thinkingLevel,
        elapsedMs: result.elapsedMs,
        thoughtsTokens: result.thoughtsTokens,
      };
    } catch (error) {
      this.stateStore.put(cid, { lastError: error?.message || '生成标题失败' }, Date.now());
      throw error;
    } finally {
      this.inFlight.delete(cid);
      this.onStateChange();
    }
  }

  async runConnectionTest() {
    const apiKey = this.keychain.getKey();
    const config = this.configStore.config;
    return this.testConnection({
      apiKey,
      model: config.model,
      thinkingLevel: config.thinkingLevel,
    });
  }
}
