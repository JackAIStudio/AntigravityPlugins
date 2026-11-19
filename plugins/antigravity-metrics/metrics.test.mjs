import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Collector, fields, parseRecord, summarize } from './metrics.mjs';

const v = value => { let n = BigInt(value), a = []; do { let x = Number(n & 127n); n >>= 7n; a.push(n ? x | 128 : x); } while (n); return Buffer.from(a); };
const field = (key, value) => typeof value === 'number' || typeof value === 'bigint' ? Buffer.concat([v(key * 8), v(value)]) : Buffer.concat([v(key * 8 + 2), v(value.length), value]);
const message = pairs => Buffer.concat(pairs.map(([k, value]) => field(k, value)));
const sample = ({ used = 56006, limit = 512000, output = 839, step = 25, timing = true } = {}) => message([
  [2, v(step)],
  [1, message([
    [4, message([[2,2816],[3,output],[5,47667],[9,465],[10,Math.max(0,output-465)]])],
    [9, message([[2,18446744073709551615n],[10,message([[1,used],[4,limit]])]])],
    ...(timing ? [
      [11, message([[1,7],[2,537639833]])],
      [12, message([[1,9],[2,686850792]])],
    ] : []),
    [21, Buffer.from('Gemini 4 Carbon (High)')],
  ])],
]);

test('native wire format retains large context, cache, model and negative checkpoint', () => {
  const r = parseRecord({idx:0,data:sample()});
  assert.equal(r.estimated,56006); assert.equal(r.limit,512000); assert.equal(r.checkpoint,-1);
  assert.deepEqual(r.steps,[25]); assert.equal(r.cache,47667); assert.equal(r.response,374);
});
test('context uses platform estimate and does not add cumulative requests', () => {
  const r = parseRecord({idx:0,data:sample()}); const s = summarize([r,{...r,idx:1}],{lastUser:20});
  assert.equal(s.used,56006); assert.equal(s.actualInput,50483); assert.equal(s.turnOutput,1678);
  assert.equal(s.percent,56006/512000*100);
});
test('reported cache-inclusive input is a floor when estimate is absent', () => {
  const r = parseRecord({idx:0,data:sample({used:0})}); assert.equal(summarize([r]).used,50483);
});
test('new user turn starts at zero output without borrowing the previous turn', () => {
  const r = parseRecord({idx:0,data:sample({step:10})}); const s=summarize([r],{lastUser:20});
  assert.equal(s.turnOutput,0); assert.equal(s.sessionOutput,839);
});
test('changing model reads its live budget and marks old context', () => {
  const r=parseRecord({idx:0,data:sample()}); const s=summarize([r],{selectedModel:'Gemini 4 Hydrogen Extra',catalog:[{label:'Gemini 4 Hydrogen (XHigh)',limit:512000}]});
  assert.equal(s.modelChanged,true); assert.equal(s.limit,512000);
  assert.equal(summarize([r],{selectedModel:'Unknown new model'}).limit,0);
});
test('session speed weights total output by stream time across turns', () => {
  const r = parseRecord({ idx: 0, data: sample() });
  const earlier = { ...r, output: 300, thinking: 300, response: 0, stream: 2, ttft: 20 };
  const latest = { ...r, idx: 1, steps: [35], output: 900, thinking: 600, response: 300, stream: 18, ttft: 7 };
  const s = summarize([earlier, latest], { lastUser: 30 });
  assert.equal(s.turnOutput, 900);
  assert.equal(s.speed, 1200 / 20);
  assert.equal(s.speedSampleCount, 2);
  assert.equal(s.latestSpeed, 900 / 18);
  assert.equal(s.ttft, 7);
});
test('short, missing and zero-output samples leave the aggregate unchanged', () => {
  const r = parseRecord({ idx: 0, data: sample() });
  const beforeCutoff = { ...r, idx: 1, output: 616, stream: 0.480, ttft: 22.167 };
  const afterCutoff = { ...r, idx: 2, output: 300, stream: 0.509, ttft: 8.679 };
  const missing = parseRecord({ idx: 3, data: sample({ timing: false }) });
  const zeroOutput = { ...r, idx: 4, output: 0 };
  for (const extra of [beforeCutoff, afterCutoff, missing, zeroOutput]) {
    const s = summarize([r, extra]);
    assert.equal(s.speed, r.output / r.stream);
    assert.equal(s.speedSampleCount, 1);
    assert.equal(s.latestSpeed, null);
    assert.equal(s.stream, extra.stream);
  }
  const s = summarize([missing]);
  assert.equal(s.speed, null);
  assert.equal(s.speedSampleCount, 0);
  assert.equal(s.ttft, null);
  assert.equal(s.stream, null);
});
test('selecting an effort uses only that model and effort, including its latest request', () => {
  const r = parseRecord({ idx: 0, data: sample() });
  const extra = { ...r, idx: 1, model: 'Gemini 4 Hydrogen (XHigh)', output: 200, stream: 5, ttft: 9 };
  const unspecified = { ...r, idx: 2, model: 'gemini-4-hydrogen', output: 2000, stream: 5 };
  const high = { ...r, idx: 3, model: 'Gemini 4 Hydrogen (High)', output: 600, stream: 3, ttft: 3 };
  const records = [r, extra, unspecified, high];

  const selected = summarize(records, { selectedModel: 'Gemini 4 Hydrogen Extra' });
  assert.equal(selected.speed, 40);
  assert.equal(selected.speedSampleCount, 1);
  assert.equal(selected.latestSpeed, 40);
  assert.equal(selected.latestOutput, 200);
  assert.equal(selected.ttft, 9);
  assert.equal(summarize(records).speed, 200);

  const newModel = summarize(records, { selectedModel: 'Gemini 4 Carbon (Medium)' });
  assert.equal(newModel.speed, null);
  assert.equal(newModel.speedSampleCount, 0);
  assert.equal(newModel.latestSpeed, null);
  assert.equal(newModel.latestOutput, null);
});
test('invalid truncated metadata fails instead of inventing a token count', () => {
  assert.throws(()=>fields(Buffer.from([10,255,255,127])));
});
test('collector follows updates, new turns, Undo and a different conversation', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ag-meter-test-'));
  const cid='11111111-1111-1111-1111-111111111111';
  const db=new DatabaseSync(path.join(dir,cid+'.db'));
  db.exec('CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER);');
  db.prepare('INSERT INTO steps VALUES(?,?)').run(20,14);
  db.prepare('INSERT INTO gen_metadata VALUES(?,?)').run(0,sample());
  const collector=new Collector(dir);
  const initial = collector.read(cid,'',[]);
  assert.equal(initial.turnOutput,839);
  assert.equal(initial.speedSampleCount,1);
  assert.equal(initial.workSeconds,null);
  db.prepare('INSERT INTO gen_metadata VALUES(?,?)').run(1,sample({used:60000,output:1000,step:30}));
  const next = collector.read(cid,'',[]);
  assert.equal(next.turnOutput,1839);
  assert.equal(next.speedSampleCount,2);
  db.prepare('INSERT INTO steps VALUES(?,?)').run(35,14);
  const newTurn = collector.read(cid,'',[]);
  assert.equal(newTurn.turnOutput,0);
  assert.equal(newTurn.speed,next.speed);
  db.exec('DELETE FROM gen_metadata WHERE idx=1; DELETE FROM steps WHERE idx=35;');
  const afterUndo = collector.read(cid,'',[]);
  assert.equal(afterUndo.turnOutput,839);
  assert.equal(afterUndo.speed,initial.speed);
  assert.equal(afterUndo.speedSampleCount,1);
  assert.equal(collector.read('22222222-2222-2222-2222-222222222222','',[]).hasData,false);
  db.close(); fs.rmSync(dir,{recursive:true});
});

const workEpoch = 1_700_000_000;
const timeAt = offset => message([[1, workEpoch + offset]]);
function stepTiming({ created, started, completed, finished, tool = false, transitions = [] }) {
  return message([
    [1, timeAt(created)],
    ...(tool ? [[4, Buffer.alloc(0)]] : []),
    ...(started === undefined ? [] : [[32, timeAt(started)]]),
    ...(completed === undefined ? [] : [[8, timeAt(completed)]]),
    ...(finished === undefined ? [] : [[7, timeAt(finished)]]),
    [26, message(transitions.map(([status, at]) => [1, message([[1, status], [2, timeAt(at)]])]))],
  ]);
}

test('work time merges model and tool execution, follows live steps and excludes pauses', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-work-time-test-'));
  const cid = '11111111-1111-1111-1111-111111111111';
  const db = new DatabaseSync(path.join(dir, `${cid}.db`));
  try {
    db.exec(`CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB);`);
    const put = db.prepare('INSERT OR REPLACE INTO steps VALUES (?, ?, ?, ?)');
    put.run(0, 14, 3, stepTiming({ created: 0 }));
    put.run(1, 15, 3, stepTiming({ created: 1, finished: 10 }));
    put.run(2, 132, 3, stepTiming({ tool: true, created: 0, started: 8, completed: 14 }));
    put.run(3, 132, 3, stepTiming({ tool: true, created: 7, started: 9, completed: 12 }));
    put.run(4, 23, 3, stepTiming({ created: 14, started: 14, completed: 99 }));
    put.run(5, 132, 2, stepTiming({ tool: true, created: 15, started: 15 }));
    put.run(6, 14, 3, stepTiming({ created: 100 }));
    put.run(7, 15, 8, stepTiming({ created: 101 }));
    put.run(8, 132, 2, stepTiming({ tool: true, created: 102, started: 103 }));

    const collector = new Collector(dir);
    assert.equal(collector.read(cid, '', []).workSeconds, 13);
    const live = collector.read(cid, 'Another model', [], { working: true, now: (workEpoch + 106) * 1000 });
    assert.equal(live.hasData, false); // Timing can arrive before the first generation record.
    assert.equal(live.workSeconds, 18);

    put.run(7, 15, 3, stepTiming({ created: 101, completed: 108 }));
    put.run(8, 132, 9, stepTiming({ tool: true, created: 102, started: 103, transitions: [[9, 106]] }));
    assert.equal(collector.read(cid, '', [], { working: true, now: (workEpoch + 120) * 1000 }).workSeconds, 20);

    put.run(8, 132, 6, stepTiming({ tool: true, created: 102, started: 103, transitions: [[9, 106], [2, 130], [6, 133]] }));
    assert.equal(collector.read(cid, '', []).workSeconds, 23);
    db.exec('DELETE FROM steps WHERE idx >= 6');
    assert.equal(collector.read(cid, '', []).workSeconds, 13);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true });
  }
});
