import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validId, requireId, selectForkPoint } from './messages.mjs';
import { RpcError, rpc } from './connection.mjs';

export class Journal {
  constructor(file) {
    this.file = file; this.data = { version: 1, operations: {} };
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.version !== 1 || !saved.operations || typeof saved.operations !== 'object') throw new Error('分叉操作记录格式不兼容。');
      this.data = saved;
    }
  }
  get(id) { return this.data.operations[id]; }
  put(id, item) {
    this.data.operations[id] = item;
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.data), { mode: 0o600 }); fs.renameSync(temp, this.file);
  }
  origin(id) { return Object.values(this.data.operations).find(o => o.newId === id); }
}

export class ForkService {
  constructor({ reader, journal, call = rpc }) { this.reader = reader; this.journal = journal; this.call = call; this.active = new Map(); }
  async fork(hub, request) {
    requireId(request.sourceId); requireId(request.requestId);
    request = { ...request, endIndex: request.endIndex ?? null };
    if (request.endIndex != null && (!Number.isInteger(request.endIndex) || request.endIndex < 0)) throw new Error('无效的分叉位置');
    const active = this.active.get(request.sourceId);
    if (active?.requestId === request.requestId) {
      if (active.endIndex !== request.endIndex) throw new Error('操作编号不匹配');
      return active.promise;
    }
    const saved = this.journal.get(request.requestId);
    if (saved) {
      if (saved.sourceId !== request.sourceId || saved.requestedIndex !== request.endIndex) throw new Error('操作编号不匹配');
      if (saved.newId) return this.result(saved);
      if (saved.state === 'failed') throw new Error(saved.message);
      if (this.active.get(request.sourceId)?.requestId === request.requestId) return this.active.get(request.sourceId).promise;
      throw new Error('上次创建结果尚未确认，请先检查会话列表。此操作不会自动重试。');
    }
    if (this.active.has(request.sourceId)) throw new Error('这条会话正在创建分支，请稍候。');
    const promise = this.run(hub, request);
    this.active.set(request.sourceId, { requestId: request.requestId, endIndex: request.endIndex, promise });
    try { return await promise; } finally { this.active.delete(request.sourceId); }
  }
  result(op) { return { newId: op.newId, sourceId: op.sourceId, endIndex: op.endIndex, projectId: op.projectId || '', title: op.title, warnings: op.warnings || [] }; }
  recover(request, now = Date.now()) {
    if (!validId(request.requestId) || !validId(request.sourceId)) return null;
    if (this.active.get(request.sourceId)?.requestId === request.requestId) return null;
    const op = this.journal.get(request.requestId);
    if (!op) return Number.isFinite(request.createdAt) && now - request.createdAt > 10000 ? { error: '连接已恢复，上次点击未提交创建请求，请重新操作。' } : null;
    if (op.sourceId !== request.sourceId || op.requestedIndex !== (request.endIndex ?? null)) return { error: '操作编号不匹配，请重新打开会话。' };
    if (op.newId) return this.result(op);
    return { error: op.state === 'failed' ? op.message : '连接已恢复，上次创建结果尚未确认。请先检查会话列表，此操作不会自动重试。' };
  }
  checkSource(id, requireIdle) {
    return typeof this.reader.assertForkable === 'function'
      ? this.reader.assertForkable(id, { requireIdle })
      : this.reader.assertIdle(id);
  }
  nativeFork(hub, sourceId, index) {
    return this.call(hub, 'ForkConversation', { sourceCascadeId: sourceId, forkAtStepIndex: index, targetForkWorkspace: 'FORK_TARGET_CURRENT_WORKSPACE' });
  }
  async createConversation(hub, op, summary, trajectory, atTip) {
    try {
      return await this.nativeFork(hub, op.sourceId, op.endIndex);
    } catch (error) {
      if (error.reason !== 'subagents') throw error;
    }
    this.checkSource(op.sourceId, atTip);
    const expected = this.reader.contentDigest(op.sourceId, op.endIndex);
    const copyId = randomUUID();
    const projectId = summary.project_id;
    const { environmentId, workspaceUris } = trajectory?.metadata || {};
    const started = await this.call(hub, 'StartCascade', {
      cascadeId: copyId,
      baseTrajectoryIdentifier: { cascadeId: op.sourceId },
      trajectoryType: trajectory?.trajectoryType || 'CORTEX_TRAJECTORY_TYPE_CASCADE',
      source: trajectory?.source || 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
      ...(projectId ? { projectEnvConfig: { projectId, environmentId } } : { workspaceUris }),
    });
    if (started.cascadeId !== copyId) throw new RpcError('复制结果尚未确认，请检查会话列表。', { uncertain: true });
    op.temporaryId = copyId;
    if (!atTip) {
      await this.call(hub, 'UpdateConversationAnnotations', { cascadeIds: [copyId], annotations: { archived: true }, mergeAnnotations: true });
    }
    const copiedThroughPoint = this.reader.contentDigest(copyId, op.endIndex) === expected;
    if (!copiedThroughPoint || (atTip && this.reader.read(copyId).at(-1)?.idx !== op.endIndex)) {
      throw new Error('复制时会话历史发生变化，请重新点击分叉。');
    }
    if (atTip) return { newCascadeId: copyId, forkedAtStepIndex: op.endIndex, newProjectId: projectId };
    // The independent copy retains the saved steps. The native fork can now cut it at the selected turn.
    return this.nativeFork(hub, copyId, op.endIndex);
  }
  async run(hub, request) {
    const summary = this.checkSource(request.sourceId, request.endIndex == null);
    const initialRows = this.reader.read(request.sourceId);
    const live = await this.call(hub, 'GetCascadeTrajectory', { cascadeId: request.sourceId, disableRehydration: true });
    const stoppedTurns = (live.trajectory?.executorMetadatas || [])
      .filter(run => run.terminationReason === 'EXECUTOR_TERMINATION_REASON_USER_CANCELED')
      .map(run => run.lastStepIdx ?? 0);
    const point = selectForkPoint(initialRows, request.endIndex, stoppedTurns, { liveStatus: live.status });
    // Re-read after the live status check. Never turn a stale visible point into a different one.
    const latestRows = this.reader.read(request.sourceId);
    const latestSummary = this.checkSource(request.sourceId, false);
    const latestStatus = latestSummary.status && latestSummary.status !== 'CASCADE_RUN_STATUS_IDLE' ? latestSummary.status : live.status;
    const latest = selectForkPoint(latestRows, request.endIndex, stoppedTurns, { liveStatus: latestStatus });
    if (latest.atTip) this.checkSource(request.sourceId, true);
    if (latest.index !== point.index || latest.turn !== point.turn) throw new Error('会话刚刚更新，请再点击一次。');
    const digestEnd = latest.atTip ? Number.MAX_SAFE_INTEGER : point.index;
    const sourceDigest = this.reader.contentDigest(request.sourceId, digestEnd);
    const base = (summary.title || '未命名会话').slice(0, 140);
    const op = { sourceId: request.sourceId, requestedIndex: request.endIndex, endIndex: point.index, turn: point.turn, title: `${base} · ${request.endIndex == null ? '副本' : `分支（第 ${point.turn} 轮）`}`, createdAt: new Date().toISOString(), state: 'pending', warnings: [] };
    this.journal.put(request.requestId, op);
    try {
      const response = await this.createConversation(hub, op, summary, live.trajectory, latest.atTip);
      if (!validId(response.newCascadeId) || response.newCascadeId === request.sourceId) {
        throw new RpcError('客户端没有返回可用的新会话编号，请检查会话列表。', { uncertain: true });
      }
      op.newId = response.newCascadeId; op.projectId = response.newProjectId || summary.project_id || '';
      op.state = 'created'; op.warnings = Array.isArray(response.warnings) ? response.warnings.map(String) : [];
      if (response.forkedAtStepIndex !== undefined && response.forkedAtStepIndex !== point.index) op.warnings.push('客户端调整了分叉位置，请核对新会话。');
      // Record creation before cleanup, rename, or verification so recovery cannot duplicate the branch.
      this.journal.put(request.requestId, op);
    } catch (error) {
      op.state = error.uncertain ? 'uncertain' : 'failed';
      this.journal.put(request.requestId, { ...op, message: error.message });
      throw error;
    } finally {
      if (op.temporaryId && op.temporaryId !== op.newId && op.state !== 'uncertain') {
        try { await this.call(hub, 'DeleteCascadeTrajectory', { cascadeId: op.temporaryId }); }
        catch { op.warnings.push('临时会话暂未清理。'); }
      }
    }
    try { await this.call(hub, 'UpdateConversationAnnotations', { cascadeIds: [op.newId], annotations: { title: op.title }, mergeAnnotations: true }); }
    catch { op.warnings.push('副本已创建，自动命名未完成，可以在侧栏重命名。'); }
    try {
      const child = await this.call(hub, 'GetCascadeTrajectory', { cascadeId: op.newId, disableRehydration: true });
      if (child.status !== 'CASCADE_RUN_STATUS_IDLE' || !child.numTotalSteps) op.warnings.push('新会话状态需要核对。');
      const rows = this.reader.read(op.newId);
      if (rows.filter(r => r.step_type === 14).length !== point.turn) op.warnings.push('新会话的历史长度与预期不同，请核对分叉位置。');
      if (this.reader.contentDigest(request.sourceId, digestEnd) !== sourceDigest) op.warnings.push('原会话在操作期间发生了更新。');
    } catch { op.warnings.push('副本已创建，结果核对暂未完成。'); }
    op.state = 'complete'; this.journal.put(request.requestId, op);
    return this.result(op);
  }
}
