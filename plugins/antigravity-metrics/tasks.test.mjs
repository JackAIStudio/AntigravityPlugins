import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Collector } from './metrics.mjs';
import { parseBackgroundTask, readBackgroundTasks, summarizeBackgroundTasks } from './tasks.mjs';

const v = value => { let n = BigInt(value), a = []; do { let x = Number(n & 127n); n >>= 7n; a.push(n ? x | 128 : x); } while (n); return Buffer.from(a); };
const field = (key, value) => typeof value === 'number' || typeof value === 'bigint'
  ? Buffer.concat([v(key * 8), v(value)])
  : Buffer.concat([v(key * 8 + 2), v(value.length), value]);
const message = pairs => Buffer.concat(pairs.map(([k, value]) => field(k, value)));

const epoch = 1_795_000_000;
const ts = offset => message([[1, epoch + offset]]);

function makeTaskDetails({ id, command = '', title = '', isDaemon = false, backgroundedAt } = {}) {
  return message([
    ...(id ? [[1, Buffer.from(id)]] : []),
    ...(command ? [[4, Buffer.from(command)]] : []),
    ...(isDaemon ? [[6, 1]] : []),
    ...(title ? [[7, Buffer.from(title)]] : []),
    ...(backgroundedAt === undefined ? [] : [[8, ts(backgroundedAt)]]),
  ]);
}

function makeMetadata({ created, started, completed, toolName = 'run_command', transitions = [] } = {}) {
  return message([
    ...(created === undefined ? [] : [[1, ts(created)]]),
    ...(toolName ? [[4, message([[2, Buffer.from(toolName)]])]] : []),
    ...(completed === undefined ? [] : [[8, ts(completed)]]),
    ...(transitions.length ? [[26, message(transitions.map(([s, at]) => [1, message([[1, s], [2, ts(at)]])]))]] : []),
    ...(started === undefined ? [] : [[32, ts(started)]]),
  ]);
}

function makeExitPayload(code) {
  return message([
    [140, message([
      [2, message([
        [1, Buffer.from(`Command exited with code ${code}.\n\nCommand output:\ndone`)],
      ])],
    ])],
  ]);
}

test('parses running, done, error exit code, stopped and daemon background tasks', () => {
  const running = parseBackgroundTask({
    idx: 50,
    status: 2,
    task_details: makeTaskDetails({ id: 'cid/task-50', title: '渲染 Clip 01', command: 'python render.py', backgroundedAt: 112 }),
    metadata: makeMetadata({ created: 100, started: 100 }),
    error_details: null,
    step_payload: null,
  });
  assert.equal(running.state, 'running');
  assert.equal(running.endedAt, null);
  assert.equal(running.title, '渲染 Clip 01');

  const done = parseBackgroundTask({
    idx: 40,
    status: 3,
    task_details: makeTaskDetails({ id: 'cid/task-40', title: '导出抽帧', command: 'python qa.py' }),
    metadata: makeMetadata({ started: 10, completed: 44 }),
    error_details: null,
    step_payload: makeExitPayload(0),
  });
  assert.equal(done.state, 'done');
  assert.equal(done.exitCode, 0);

  const failedExit = parseBackgroundTask({
    idx: 30,
    status: 3,
    task_details: makeTaskDetails({ id: 'cid/task-30', title: '上传封面', command: 'node upload.mjs' }),
    metadata: makeMetadata({ started: 50, completed: 69 }),
    error_details: null,
    step_payload: makeExitPayload(1),
  });
  assert.equal(failedExit.state, 'error');
  assert.equal(failedExit.exitCode, 1);

  const stoppedDaemon = parseBackgroundTask({
    idx: 20,
    status: 6,
    task_details: makeTaskDetails({ id: 'cid/task-20', title: '启动开发服务器', command: 'npm run dev', isDaemon: true }),
    metadata: makeMetadata({ started: 0, transitions: [[1, 0], [2, 0]] }),
    error_details: null,
    step_payload: null,
  });
  assert.equal(stoppedDaemon.state, 'stopped');
  assert.equal(stoppedDaemon.isDaemon, true);
  assert.equal(stoppedDaemon.endedAt, null);

  const stoppedWithTransition = parseBackgroundTask({
    idx: 25,
    status: 6,
    task_details: makeTaskDetails({ id: 'cid/task-25', title: '取消渲染', command: 'ffmpeg ...' }),
    metadata: makeMetadata({ started: 70, transitions: [[2, 70], [6, 95]] }),
    error_details: null,
    step_payload: null,
  });
  assert.equal(stoppedWithTransition.state, 'stopped');
  assert.equal(stoppedWithTransition.endedAt, (epoch + 95) * 1000);

  const summary = summarizeBackgroundTasks([done, failedExit, stoppedDaemon, stoppedWithTransition, running], (epoch + 128) * 1000);
  assert.equal(summary.total, 5);
  assert.equal(summary.running, 1);
  assert.equal(summary.done, 1);
  assert.equal(summary.error, 1);
  assert.equal(summary.stopped, 2);
  assert.equal(summary.activeSeconds, 28);
  assert.equal(summary.items[0].id, 'cid/task-50');
  assert.equal(summary.items[0].elapsedSeconds, 28);
  assert.equal(summary.items.find(x => x.id === 'cid/task-40').elapsedSeconds, 34);
  assert.equal(summary.items.find(x => x.id === 'cid/task-20').elapsedSeconds, null);
  assert.equal(summary.items.find(x => x.id === 'cid/task-25').elapsedSeconds, 25);
});

test('falls back to command line when title is missing and truncates huge commands', () => {
  const longCmd = `# comment\npython3 render.py ${'x'.repeat(800)}`;
  const task = parseBackgroundTask({
    idx: 12,
    status: 3,
    task_details: makeTaskDetails({ id: 'cid/task-12', command: longCmd }),
    metadata: makeMetadata({ started: 0, completed: 5 }),
    error_details: null,
    step_payload: null,
  });
  assert.ok(task.title.startsWith('python3 render.py'));
  assert.ok(task.title.length <= 60);
  assert.equal(task.command.length, 601);
  assert.ok(task.command.endsWith('…'));
});

test('collector reads live background task durations, tracks transitions and tolerates legacy schemas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-bg-tasks-test-'));
  const cid = '33333333-3333-3333-3333-333333333333';
  const db = new DatabaseSync(path.join(dir, `${cid}.db`));
  try {
    db.exec(`CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, task_details BLOB, error_details BLOB, step_payload BLOB);`);
    const put = db.prepare('INSERT OR REPLACE INTO steps VALUES (?, ?, ?, ?, ?, ?, ?)');
    put.run(1, 132, 2, makeMetadata({ started: 100 }), makeTaskDetails({ id: `${cid}/task-1`, title: '渲染 60fps 成片', command: 'python render.py' }), null, null);

    const collector = new Collector(dir);
    const t1 = collector.read(cid, '', [], { now: (epoch + 115) * 1000 });
    assert.equal(t1.backgroundTasks.total, 1);
    assert.equal(t1.backgroundTasks.running, 1);
    assert.equal(t1.backgroundTasks.activeSeconds, 15);

    // Even when DB mtime/size does not change (cache hit), running duration advances with `now`.
    const t2 = collector.read(cid, '', [], { now: (epoch + 142) * 1000 });
    assert.equal(t2.backgroundTasks.activeSeconds, 42);
    assert.equal(t2.backgroundTasks.items[0].elapsedSeconds, 42);

    // Task completes cleanly.
    put.run(1, 132, 3, makeMetadata({ started: 100, completed: 150 }), makeTaskDetails({ id: `${cid}/task-1`, title: '渲染 60fps 成片', command: 'python render.py' }), null, makeExitPayload(0));
    const t3 = collector.read(cid, '', [], { now: (epoch + 180) * 1000 });
    assert.equal(t3.backgroundTasks.running, 0);
    assert.equal(t3.backgroundTasks.done, 1);
    assert.equal(t3.backgroundTasks.activeSeconds, null);
    assert.equal(t3.backgroundTasks.items[0].elapsedSeconds, 50);

    // Legacy table without task_details column returns empty safely.
    const legacy = new DatabaseSync(':memory:');
    legacy.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB);');
    assert.deepEqual(readBackgroundTasks(legacy), []);
    legacy.close();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true });
  }
});
