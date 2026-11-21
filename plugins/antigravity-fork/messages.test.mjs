import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConversationReader, selectForkPoint, validId } from './messages.mjs';

const rows = [
  { idx: 0, step_type: 14, status: 3 },
  { idx: 1, step_type: 15, status: 3 },
  { idx: 2, step_type: 132, status: 3 },
  { idx: 3, step_type: 15, status: 3 },
  { idx: 4, step_type: 14, status: 3 },
  { idx: 5, step_type: 15, status: 3 },
];
test('forks only at a completed turn, never between a tool call and its result', () => {
  assert.deepEqual(selectForkPoint(rows, 3), { index: 3, turn: 1, keptRows: 4, atTip: false });
  assert.deepEqual(selectForkPoint(rows, null), { index: 5, turn: 2, keptRows: 6, atTip: true });
  for (const i of [0, 1, 2, 4, 999, -1, 1.5]) assert.throws(() => selectForkPoint(rows, i));
});
test('does not fork a pending turn, a running tool, or an empty conversation', () => {
  assert.throws(() => selectForkPoint([], null));
  assert.throws(() => selectForkPoint([{ idx: 0, step_type: 14, status: 3 }], null));
  for (const status of [1, 2, 8, 9, 11]) {
    assert.throws(() => selectForkPoint(rows.map(r => r.idx === 2 ? { ...r, status } : r), 3));
  }
});
test('allows forking an earlier completed turn while a later turn is running, but blocks running tips and queued turns', () => {
  const runningTurn2 = [
    ...rows.slice(0, 5),
    { idx: 5, step_type: 132, status: 2 },
    { idx: 6, step_type: 15, status: 8 },
  ];
  assert.deepEqual(
    selectForkPoint(runningTurn2, 3, [], { liveStatus: 'CASCADE_RUN_STATUS_RUNNING' }),
    { index: 3, turn: 1, keptRows: 4, atTip: false },
  );
  assert.throws(() => selectForkPoint(runningTurn2, null, [], { liveStatus: 'CASCADE_RUN_STATUS_RUNNING' }), /正在运行/);
  assert.throws(() => selectForkPoint(rows, 5, [], { liveStatus: 'CASCADE_RUN_STATUS_RUNNING' }), /正在运行/);
  const queuedNext = [
    ...rows.slice(0, 4),
    { idx: 4, step_type: 14, status: 11 },
  ];
  assert.throws(() => selectForkPoint(queuedNext, 3, [], { liveStatus: 'CASCADE_RUN_STATUS_RUNNING' }), /仍在运行中/);
});
test('allows completed turns that still have a background task running, while rejecting unsettled boundary steps', () => {
  const withBgTask = [
    { idx: 0, step_type: 14, status: 3, has_task: 0 },
    { idx: 1, step_type: 132, status: 2, has_task: 1 },
    { idx: 2, step_type: 15, status: 3, has_task: 0 },
  ];
  assert.deepEqual(selectForkPoint(withBgTask, null), { index: 2, turn: 1, keptRows: 3, atTip: true });
  assert.deepEqual(selectForkPoint(withBgTask, 2), { index: 2, turn: 1, keptRows: 3, atTip: true });
  assert.throws(() => selectForkPoint(withBgTask.slice(0, 2), 1), /完成后再分叉/);
});
test('a stopped turn can be selected even without a planner response', () => {
  const stopped = [{ idx: 0, step_type: 14, status: 3 }, { idx: 1, step_type: 17, status: 3 }];
  assert.deepEqual(selectForkPoint(stopped, null, [1]), { index: 1, turn: 1, keptRows: 2, atTip: true });
  assert.deepEqual(selectForkPoint([...stopped, ...rows.slice(4)], 1, [1]), { index: 1, turn: 1, keptRows: 2, atTip: false });
  assert.throws(() => selectForkPoint(stopped, null, [0]), /手动停止/);
});
test('uses actual step indexes after pagination; rejects path-like IDs', () => {
  assert.equal(selectForkPoint(rows.map(r => ({ ...r, idx: r.idx + 80 })), 83).index, 83);
  assert.equal(validId('../conversation'), false);
  assert.equal(validId('0'.repeat(36)), false);
});
test('reader cannot mutate source and fingerprints payload changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-fork-reader-'));
  const id = '11111111-1111-4111-8111-111111111111';
  try {
    fs.mkdirSync(path.join(root, 'conversations'));
    const file = path.join(root, 'conversations', `${id}.db`);
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,status INTEGER,step_payload BLOB)');
    for (const r of rows) db.prepare('INSERT INTO steps VALUES(?,?,?,?)').run(r.idx,r.step_type,r.status,Buffer.from(String(r.idx)));
    db.close();
    const bytes = fs.readFileSync(file), reader = new ConversationReader(root);
    assert.deepEqual(reader.read(id).map(r => ({ ...r })), rows);
    const digest = reader.contentDigest(id);
    assert.deepEqual(fs.readFileSync(file), bytes);
    const edit = new DatabaseSync(file); edit.prepare('UPDATE steps SET step_payload=? WHERE idx=5').run(Buffer.from('changed')); edit.close();
    assert.notEqual(reader.contentDigest(id), digest);
    assert.throws(() => reader.read('../invalid'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('reader detects task_details and allows non-idle historical checks or background tasks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-fork-reader-bg-'));
  const id = '11111111-1111-4111-8111-111111111111';
  try {
    fs.mkdirSync(path.join(root, 'conversations'));
    const convDb = new DatabaseSync(path.join(root, 'conversations', `${id}.db`));
    convDb.exec('CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,status INTEGER,task_details BLOB,step_payload BLOB)');
    convDb.prepare('INSERT INTO steps VALUES(?,?,?,?,?)').run(0, 14, 3, null, Buffer.from('0'));
    convDb.prepare('INSERT INTO steps VALUES(?,?,?,?,?)').run(1, 132, 2, Buffer.from('task'), Buffer.from('1'));
    convDb.prepare('INSERT INTO steps VALUES(?,?,?,?,?)').run(2, 15, 3, null, Buffer.from('2'));
    convDb.close();
    const sumDb = new DatabaseSync(path.join(root, 'conversation_summaries.db'));
    sumDb.exec('CREATE TABLE conversation_summaries(conversation_id TEXT PRIMARY KEY,title TEXT,step_count INTEGER,status TEXT,project_id TEXT,not_fully_idle INTEGER,parent_conversation_id TEXT,battle_id TEXT)');
    sumDb.prepare('INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?,?,?)').run(id, '测试', 3, 'CASCADE_RUN_STATUS_IDLE', '', 1, '', '');
    sumDb.close();
    const reader = new ConversationReader(root);
    const readRows = reader.read(id).map(r => ({ ...r }));
    assert.deepEqual(readRows.map(r => r.has_task), [0, 1, 0]);
    assert.equal(reader.assertForkable(id, { requireIdle: true }).not_fully_idle, 1);
    const edit = new DatabaseSync(path.join(root, 'conversation_summaries.db'));
    edit.prepare("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_RUNNING' WHERE conversation_id=?").run(id);
    edit.close();
    assert.equal(reader.assertForkable(id, { requireIdle: false }).status, 'CASCADE_RUN_STATUS_RUNNING');
    assert.throws(() => reader.assertForkable(id, { requireIdle: true }), /正在运行/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
