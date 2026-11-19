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
  assert.deepEqual(selectForkPoint(rows, 3), { index: 3, turn: 1, keptRows: 4 });
  assert.deepEqual(selectForkPoint(rows, null), { index: 5, turn: 2, keptRows: 6 });
  for (const i of [0, 1, 2, 4, 999, -1, 1.5]) assert.throws(() => selectForkPoint(rows, i));
});
test('does not fork a pending turn, a running tool, or an empty conversation', () => {
  assert.throws(() => selectForkPoint([], null));
  assert.throws(() => selectForkPoint([{ idx: 0, step_type: 14, status: 3 }], null));
  for (const status of [1, 2, 8, 9, 11]) {
    assert.throws(() => selectForkPoint(rows.map(r => r.idx === 2 ? { ...r, status } : r), 3));
  }
});
test('a stopped turn can be selected even without a planner response', () => {
  const stopped = [{ idx: 0, step_type: 14, status: 3 }, { idx: 1, step_type: 17, status: 3 }];
  assert.deepEqual(selectForkPoint(stopped, null, [1]), { index: 1, turn: 1, keptRows: 2 });
  assert.deepEqual(selectForkPoint([...stopped, ...rows.slice(4)], 1, [1]), { index: 1, turn: 1, keptRows: 2 });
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
