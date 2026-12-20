import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Collector, cleanModelLabel, estimateTokensFromText, fields, normalizeModel, parseRecord, summarize } from './metrics.mjs';

const v = value => { let n = BigInt(value), a = []; do { let x = Number(n & 127n); n >>= 7n; a.push(n ? x | 128 : x); } while (n); return Buffer.from(a); };
const field = (key, value) => typeof value === 'number' || typeof value === 'bigint' ? Buffer.concat([v(key * 8), v(value)]) : Buffer.concat([v(key * 8 + 2), v(value.length), value]);
const message = pairs => Buffer.concat(pairs.map(([k, value]) => field(k, value)));
const sample = ({ used = 56006, input = 2816, cache = 47667, limit = 512000, output = 839, step = 25, timing = true } = {}) => message([
  [2, v(step)],
  [1, message([
    [4, message([
      ...(input > 0 ? [[2, input]] : []),
      ...(output > 0 ? [[3, output]] : []),
      ...(cache > 0 ? [[5, cache]] : []),
      ...(output > 0 ? [[9, Math.min(465, output)], [10, Math.max(0, output - 465)]] : []),
    ])],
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
test('context prefers model-reported input + cache over inflated platform byte estimates', () => {
  const r = parseRecord({ idx: 0, data: sample({ used: 690961, input: 201433, cache: 19452 }) });
  const s = summarize([r, { ...r, idx: 1 }], { lastUser: 20 });
  assert.equal(s.used, 220885);
  assert.equal(s.exactUsed, 220885);
  assert.equal(s.actualInput, 220885);
  assert.equal(s.estimated, 690961);
  assert.equal(s.usedEstimated, false);
  assert.equal(s.contextSource, 'exact');
  assert.equal(s.turnOutput, 1678);
  assert.equal(s.percent, 220885 / 512000 * 100);
});
test('aborted trailing record without usage retains last reported input instead of jumping to inflated estimate', () => {
  const completed = parseRecord({ idx: 0, data: sample({ used: 652682, input: 3857, cache: 220334, step: 150 }) });
  const aborted = parseRecord({ idx: 1, data: sample({ used: 690961, input: 0, cache: 0, output: 0, step: 151, timing: false }) });
  const s = summarize([completed, aborted], { lastUser: 145 });
  assert.equal(s.used, 224191);
  assert.equal(s.actualInput, 224191);
  assert.equal(s.cache, 220334);
  assert.equal(s.usedEstimated, false);
  assert.equal(s.contextSource, 'exact');
});
test('platform estimate acts as fallback only when no model input tokens have been reported yet', () => {
  const r = parseRecord({ idx: 0, data: sample({ used: 27063, input: 0, cache: 0, output: 0, timing: false }) });
  const s = summarize([r]);
  assert.equal(s.used, 27063);
  assert.equal(s.usedEstimated, true);
  assert.equal(s.contextSource, 'platform-estimate');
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

test('model label cleaning strips Antigravity 2.38 in-flight suffix while preserving decimal versions', () => {
  const polluted = 'Select model, current: Gemini 4 Neon Extra High. Applies to /btw and messages sent after this turn';
  assert.equal(cleanModelLabel(polluted), 'Gemini 4 Neon Extra High');
  assert.equal(normalizeModel(polluted), normalizeModel('Gemini 4 Neon (XHigh)'));

  const decimalModel = 'Select model, current: Claude Opus 5.5 (High). Applies to /btw and messages sent after this turn';
  assert.equal(cleanModelLabel(decimalModel), 'Claude Opus 5.5 (High)');
  assert.equal(normalizeModel(decimalModel), normalizeModel('Claude Opus 5.5 (High)'));
  assert.equal(cleanModelLabel('Gemini 3.5 Flash Lite'), 'Gemini 3.5 Flash Lite');

  const r = { ...parseRecord({ idx: 0, data: sample({ used: 264000, limit: 512000, output: 1200 }) }), model: 'Gemini 4 Neon (XHigh)', stream: 10 };
  const s = summarize([r], {
    selectedModel: polluted,
    catalog: [{ label: 'Gemini 4 Neon (XHigh)', limit: 512000 }],
    working: true,
  });
  assert.equal(s.modelChanged, false);
  assert.equal(s.limit, 512000);
  assert.equal(s.speed, 120);
  assert.equal(s.speedSource, 'session');
  assert.equal(s.speedEstimated, false);
});

test('speed falls back cleanly from session samples to short samples and cross-session baseline', () => {
  const base = parseRecord({ idx: 0, data: sample({ output: 300 }) });
  const short1 = { ...base, idx: 0, model: 'Gemini 4 Neon (XHigh)', output: 360, stream: 1.8 };
  const short2 = { ...base, idx: 1, model: 'Gemini 4 Neon (XHigh)', output: 240, stream: 1.2 };
  const burst = { ...base, idx: 2, model: 'Gemini 4 Neon (XHigh)', output: 500, stream: 0.4 };
  const baselines = {
    byModel: {
      gemini4neonxhigh: { speed: 125, speedSampleCount: 40, initialContext: 25000, initialContextSamples: 5 },
      gemini4hydrogenxhigh: { speed: 270, speedSampleCount: 12, initialContext: 30000, initialContextSamples: 2 },
    },
    globalInitialContext: 25000,
  };

  // Only short valid streams (0.8s..2s) -> session-short estimate
  const shortOnly = summarize([short1, short2], { selectedModel: 'Gemini 4 Neon (XHigh)', baselines });
  assert.equal(shortOnly.speedSource, 'session-short');
  assert.equal(shortOnly.speedEstimated, true);
  assert.equal(shortOnly.speed, 600 / 3);
  assert.equal(shortOnly.speedSampleCount, 0);
  assert.equal(shortOnly.shortSpeedSampleCount, 2);

  // Only <0.8s burst -> ignore burst and fall back to same-model cross-session baseline
  const burstOnly = summarize([burst], { selectedModel: 'Gemini 4 Neon (XHigh)', baselines });
  assert.equal(burstOnly.speedSource, 'baseline');
  assert.equal(burstOnly.speedEstimated, true);
  assert.equal(burstOnly.speed, 125);
  assert.equal(burstOnly.baselineSpeedSampleCount, 40);

  // Switching to another model uses that model's baseline instead of blanking out
  const switched = summarize([short1], {
    selectedModel: 'Gemini 4 Hydrogen Extra High',
    catalog: [{ label: 'Gemini 4 Hydrogen (XHigh)', limit: 512000 }],
    baselines,
  });
  assert.equal(switched.speedSource, 'baseline');
  assert.equal(switched.speed, 270);
  assert.equal(switched.limit, 512000);

  // Once a >=2s sample arrives, immediately upgrades to exact session speed
  const longSample = { ...base, idx: 3, model: 'Gemini 4 Neon (XHigh)', output: 1000, stream: 8 };
  const exact = summarize([short1, short2, longSample], { selectedModel: 'Gemini 4 Neon (XHigh)', baselines });
  assert.equal(exact.speedSource, 'session');
  assert.equal(exact.speedEstimated, false);
  assert.equal(exact.speed, 125);
  assert.equal(exact.speedSampleCount, 1);
});

test('collector estimates first-turn context and in-flight deltas from local baselines and pending steps', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-progressive-test-'));
  const historyCid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const freshCid = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const catalog = [{ label: 'Gemini 4 Carbon (High)', limit: 512000 }];
  const userPayload = text => message([[1, 14], [19, message([[2, Buffer.from(text)]])]]);
  const promptText = '请帮我分析这个项目的架构设计与性能瓶颈，重点检查数据库查询路径、缓存失效机制和前端渲染频率。'.repeat(6);
  const expectedPromptTokens = estimateTokensFromText(promptText);
  assert.ok(expectedPromptTokens >= 100);

  const histDb = new DatabaseSync(path.join(dir, `${historyCid}.db`));
  const freshDb = new DatabaseSync(path.join(dir, `${freshCid}.db`));
  try {
    const schema = `CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);`;
    histDb.exec(schema);
    histDb.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?)').run(0, 14, 3, stepTiming({ created: 0 }), userPayload('hello'));
    histDb.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(0, sample({ used: 86000, input: 16000, cache: 40000, limit: 512000, output: 1000, step: 1 }));

    freshDb.exec(schema);
    freshDb.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?)').run(0, 14, 3, stepTiming({ created: 10 }), userPayload(promptText));

    const collector = new Collector(dir);

    // Empty cid (new conversation page before send) provides modelMeta for zero-latency transition
    // and ignores inflated platform estimate (86000) in favor of reported input+cache (56000)
    const beforeSend = collector.read('', 'Gemini 4 Carbon (High)', catalog, { working: false });
    assert.equal(beforeSend.hasData, false);
    assert.equal(beforeSend.hasEstimate, false);
    assert.equal(beforeSend.limit, 512000);
    assert.equal(beforeSend.modelMeta.baselineInitialContext, 56000);
    assert.ok(Math.abs(beforeSend.modelMeta.baselineSpeed - 1000 / 9.686850792) < 0.01);

    // New conversation after sending first prompt (no gen_metadata yet) shows cold-estimate + baseline speed
    const firstTurn = collector.read(freshCid, 'Gemini 4 Carbon (High)', catalog, { working: true });
    assert.equal(firstTurn.hasData, false);
    assert.equal(firstTurn.hasEstimate, true);
    assert.equal(firstTurn.contextSource, 'cold-estimate');
    assert.equal(firstTurn.usedEstimated, true);
    assert.equal(firstTurn.used, 56000 + expectedPromptTokens);
    assert.equal(firstTurn.limit, 512000);
    assert.equal(firstTurn.speedSource, 'baseline');
    assert.equal(firstTurn.speedEstimated, true);

    // Once first gen_metadata completes, switches cleanly to exact model-reported input+cache (58000, not inflated 92000)
    freshDb.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(0, sample({ used: 92000, input: 18000, cache: 40000, limit: 512000, output: 900, step: 1 }));
    const afterFirst = collector.read(freshCid, 'Gemini 4 Carbon (High)', catalog, { working: false });
    assert.equal(afterFirst.hasData, true);
    assert.equal(afterFirst.contextSource, 'exact');
    assert.equal(afterFirst.usedEstimated, false);
    assert.equal(afterFirst.used, 58000);
    assert.equal(afterFirst.speedSource, 'session');
    assert.equal(afterFirst.speedEstimated, false);

    // Sending a second substantial prompt while working overlays pending delta; stopping reverts to exact
    freshDb.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?)').run(2, 14, 3, stepTiming({ created: 30 }), userPayload(promptText));
    const duringSecond = collector.read(freshCid, 'Gemini 4 Carbon (High)', catalog, { working: true });
    assert.equal(duringSecond.contextSource, 'turn-estimate');
    assert.equal(duringSecond.usedEstimated, true);
    assert.equal(duringSecond.exactUsed, 58000);
    assert.equal(duringSecond.used, 58000 + expectedPromptTokens);

    const idleAgain = collector.read(freshCid, 'Gemini 4 Carbon (High)', catalog, { working: false });
    assert.equal(idleAgain.contextSource, 'exact');
    assert.equal(idleAgain.usedEstimated, false);
    assert.equal(idleAgain.used, 58000);
  } finally {
    histDb.close();
    freshDb.close();
    fs.rmSync(dir, { recursive: true });
  }
});
