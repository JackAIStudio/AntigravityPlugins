import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForkService, Journal } from './fork.mjs';
import { isSupported, RpcError, rpc } from './connection.mjs';

const sourceId = '11111111-1111-4111-8111-111111111111', newId = '22222222-2222-4222-8222-222222222222', requestId = '33333333-3333-4333-8333-333333333333';
const rows = [{ idx: 0, step_type: 14, status: 3 }, { idx: 1, step_type: 15, status: 3 }, { idx: 2, step_type: 14, status: 3 }, { idx: 3, step_type: 15, status: 3 }];
function setup(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-fork-service-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const calls = [], journal = new Journal(path.join(root, 'operations.json'));
  const reader = { assertIdle: () => ({ title: '测试', project_id: 'outside-of-project' }), read: id => id === sourceId ? rows : rows.slice(0, 2), contentDigest: () => 'unchanged' };
  const call = async (hub, method, body) => {
    calls.push({ method, body });
    if (overrides[method]) return overrides[method](body);
    if (method === 'GetCascadeTrajectory') return { status: 'CASCADE_RUN_STATUS_IDLE', numTotalSteps: body.cascadeId === sourceId ? 4 : 3 };
    if (method === 'ForkConversation') return { newCascadeId: newId, forkedAtStepIndex: 1, newProjectId: 'outside-of-project' };
    return {};
  };
  return { service: new ForkService({ reader, journal, call }), journal, calls, reader };
}
const request = () => ({ sourceId, requestId, endIndex: 1 });
test('supports both verified app release series', () => {
  for (const version of ['2.32.2', '2.33.0', '2.33.1']) assert.equal(isSupported(version), true);
  for (const version of ['', '2.31.0', '2.34.0']) assert.equal(isSupported(version), false);
});
test('native fork preserves selected boundary, persists origin, and deduplicates repeated delivery', async t => {
  const { service, calls, journal } = setup(t);
  const result = await service.fork({}, request());
  assert.equal(result.newId, newId); assert.deepEqual(result.warnings, []);
  assert.equal(journal.origin(newId).sourceId, sourceId);
  assert.equal(journal.origin(newId).turn, 1);
  await service.fork({}, request());
  assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 1);
  assert.deepEqual(calls.find(c => c.method === 'ForkConversation').body, { sourceCascadeId: sourceId, forkAtStepIndex: 1, targetForkWorkspace: 'FORK_TARGET_CURRENT_WORKSPACE' });
});
test('a saved cancellation at step zero permits a fork before the first assistant step', async t => {
  const { service, reader, calls } = setup(t, {
    GetCascadeTrajectory: () => ({
      status: 'CASCADE_RUN_STATUS_IDLE', numTotalSteps: 1,
      trajectory: { executorMetadatas: [{ terminationReason: 'EXECUTOR_TERMINATION_REASON_USER_CANCELED' }] },
    }),
    ForkConversation: () => ({ newCascadeId: newId, forkedAtStepIndex: 0 }),
  });
  reader.read = id => id === sourceId ? rows.slice(0, 1) : rows.slice(0, 2);
  const result = await service.fork({}, { ...request(), endIndex: null });
  assert.equal(result.endIndex, 0);
  assert.deepEqual(result.warnings, []);
  assert.equal(calls.find(c => c.method === 'ForkConversation').body.forkAtStepIndex, 0);
});
test('an interrupted tip with subagent history becomes an independent native copy', async t => {
  const stoppedRows = [...rows.slice(0, 3), { idx: 3, step_type: 15, status: 6 }];
  let copyId;
  const { service, reader, calls, journal } = setup(t, {
    GetCascadeTrajectory: () => ({
      status: 'CASCADE_RUN_STATUS_IDLE', numTotalSteps: 4,
      trajectory: { metadata: { environmentId: 'local-env', workspaceUris: ['file:///project'] } },
    }),
    ForkConversation: () => { throw new RpcError('unsupported', { reason: 'subagents' }); },
    StartCascade: body => { copyId = body.cascadeId; return { cascadeId: copyId }; },
  });
  reader.read = () => stoppedRows;
  reader.assertIdle = () => ({ title: '测试', project_id: 'local-project' });
  const result = await service.fork({}, { ...request(), endIndex: 3 });
  assert.equal(result.newId, copyId);
  assert.notEqual(copyId, sourceId);
  assert.equal(result.endIndex, 3);
  assert.deepEqual(result.warnings, []);
  assert.equal(journal.origin(copyId).sourceId, sourceId);
  const start = calls.find(c => c.method === 'StartCascade').body;
  assert.deepEqual(start.baseTrajectoryIdentifier, { cascadeId: sourceId });
  assert.deepEqual(start.projectEnvConfig, { projectId: 'local-project', environmentId: 'local-env' });
  assert.equal('workspaceUris' in start, false);
  assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 1);
  assert.equal(calls.some(c => c.method === 'DeleteCascadeTrajectory'), false);
});
test('historical fork uses the selected boundary and removes only the temporary copy', async t => {
  let copyId;
  const { service, reader, calls, journal } = setup(t, {
    ForkConversation: body => {
      if (body.sourceCascadeId === sourceId) throw new RpcError('unsupported', { reason: 'subagents' });
      assert.equal(body.sourceCascadeId, copyId);
      assert.equal(body.forkAtStepIndex, 1);
      return { newCascadeId: newId, forkedAtStepIndex: 1 };
    },
    StartCascade: body => { copyId = body.cascadeId; return { cascadeId: copyId }; },
    DeleteCascadeTrajectory: body => {
      assert.deepEqual(body, { cascadeId: copyId });
      assert.equal(journal.get(requestId).newId, newId);
    },
  });
  reader.read = id => id === newId ? rows.slice(0, 2) : rows;
  const result = await service.fork({}, request());
  assert.equal(result.newId, newId);
  assert.equal(result.sourceId, sourceId);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(calls.find(c => c.method === 'UpdateConversationAnnotations').body, {
    cascadeIds: [copyId], annotations: { archived: true }, mergeAnnotations: true,
  });
  assert.equal(calls.filter(c => c.method === 'DeleteCascadeTrajectory').length, 1);
});
test('a changed copy is not opened as the requested stopping point', async t => {
  let copyId;
  const { service, reader, calls, journal } = setup(t, {
    ForkConversation: () => { throw new RpcError('unsupported', { reason: 'subagents' }); },
    StartCascade: body => { copyId = body.cascadeId; return { cascadeId: copyId }; },
  });
  reader.read = id => id === sourceId ? rows : [...rows, { idx: 4, step_type: 14, status: 3 }];
  await assert.rejects(service.fork({}, { ...request(), endIndex: 3 }), /历史发生变化/);
  assert.equal(journal.get(requestId).state, 'failed');
  assert.equal(journal.get(requestId).newId, undefined);
  assert.deepEqual(calls.find(c => c.method === 'DeleteCascadeTrajectory').body, { cascadeId: copyId });
});
test('rename failure returns the created conversation, never retries creation', async t => {
  const { service, calls } = setup(t, { UpdateConversationAnnotations: () => { throw Error('offline'); } });
  const result = await service.fork({}, request()); assert.equal(result.newId, newId); assert.equal(result.warnings.length, 1);
  await service.fork({}, request()); assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 1);
});
test('uncertain transport failure stays recorded across restart and cannot be blindly retried', async t => {
  const { service, journal, calls, reader } = setup(t, { ForkConversation: () => { throw new RpcError('timeout', { uncertain: true }); } });
  await assert.rejects(service.fork({}, request()), /timeout/);
  const next = new ForkService({ reader, journal: new Journal(journal.file), call: () => { throw Error('must not call'); } });
  await assert.rejects(next.fork({}, request()), /不会自动重试/);
  assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 1);
  assert.equal(calls.some(c => c.method === 'StartCascade'), false);
});
test('running source is rejected before a mutation', async t => {
  const { service, calls } = setup(t, { GetCascadeTrajectory: () => ({ status: 'CASCADE_RUN_STATUS_RUNNING' }) });
  await assert.rejects(service.fork({}, request()), /正在运行/);
  assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 0);
});
test('a new turn arriving during validation does not silently shift a full-copy boundary', async t => {
  const { service, calls, reader } = setup(t);
  let reads = 0;
  reader.read = () => ++reads === 1 ? rows : [...rows, { idx: 4, step_type: 14, status: 3 }, { idx: 5, step_type: 15, status: 3 }];
  await assert.rejects(service.fork({}, { ...request(), endIndex: null }), /刚刚更新/);
  assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 0);
});
test('simultaneous clicks serialize creation for one source', async t => {
  let release;
  const { service, calls } = setup(t, { ForkConversation: () => new Promise(r => { release = () => r({ newCascadeId: newId, forkedAtStepIndex: 1 }); }) });
  const first = service.fork({}, request());
  const repeated = service.fork({}, request());
  await new Promise(r => setImmediate(r));
  await assert.rejects(service.fork({}, { ...request(), requestId: '44444444-4444-4444-8444-444444444444' }), /正在创建/);
  release(); assert.deepEqual(await first, await repeated); assert.equal(calls.filter(c => c.method === 'ForkConversation').length, 1);
});
test('RPC never retries ambiguous writes and never exposes raw server error messages', async () => {
  let calls = 0;
  await assert.rejects(rpc({ httpPort: 1234, csrfToken: 'test' }, 'ForkConversation', {}, { fetcher: async () => { calls++; throw Error('sensitive'); } }), error => error.uncertain && !error.message.includes('sensitive'));
  assert.equal(calls, 1);
  await assert.rejects(rpc({}, 'RevertToCascadeStep', {}), /不允许/);
});
test('only the known subagent rejection is safe to handle with a separate creation path', async () => {
  const known = 'internal: failed to create forked conversation: forking is not supported for conversations that have invoked subagents (error ID: 123abc)';
  const hub = { httpPort: 1234, csrfToken: 'test' };
  const fetcher = message => async () => new Response(JSON.stringify({ code: 'internal', message }), { status: 500 });
  await assert.rejects(rpc(hub, 'ForkConversation', {}, { fetcher: fetcher(known) }), error => error.reason === 'subagents' && !error.uncertain && !error.message.includes('123abc'));
  await assert.rejects(rpc(hub, 'ForkConversation', {}, { fetcher: fetcher('private details') }), error => !error.reason && error.uncertain && !error.message.includes('private'));
  await assert.rejects(rpc(hub, 'StartCascade', {}, { fetcher: fetcher(known) }), error => !error.reason && error.uncertain);
});
test('reconnection recovers the existing child instead of leaving the UI busy or creating again', async t => {
  const { service, journal, reader } = setup(t);
  const created = await service.fork({}, request());
  const restarted = new ForkService({ reader, journal: new Journal(journal.file), call: () => { throw Error('must not call'); } });
  assert.deepEqual(restarted.recover(request()), created);
  assert.match(restarted.recover({ ...request(), requestId: '44444444-4444-4444-8444-444444444444', createdAt: 1000 }, 12000).error, /未提交/);
  journal.put('55555555-5555-4555-8555-555555555555', { sourceId, requestedIndex: 1, state: 'pending' });
  assert.match(service.recover({ ...request(), requestId: '55555555-5555-4555-8555-555555555555' }).error, /不会自动重试/);
});
