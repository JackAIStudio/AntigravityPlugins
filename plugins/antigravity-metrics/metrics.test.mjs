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
const sample = ({ used = 56006, limit = 512000, output = 839, step = 25 } = {}) => message([
  [2, v(step)],
  [1, message([
    [4, message([[2,2816],[3,output],[5,47667],[9,465],[10,Math.max(0,output-465)]])],
    [9, message([[2,18446744073709551615n],[10,message([[1,used],[4,limit]])]])],
    [11, message([[1,7],[2,537639833]])],
    [12, message([[1,9],[2,686850792]])],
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
  assert.equal(s.percent,56006/512000*100); assert.equal(s.speed,374/9.686850792);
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
test('buffered output uses end-to-end average, not an inflated instantaneous rate', () => {
  const r=parseRecord({idx:0,data:sample()}); const s=summarize([{...r,stream:.02,ttft:10}]);
  assert.equal(s.speedFallback,true); assert.equal(s.speed,374/10.02);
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
  assert.equal(collector.read(cid,'',[]).turnOutput,839);
  db.prepare('INSERT INTO gen_metadata VALUES(?,?)').run(1,sample({used:60000,output:1000,step:30}));
  assert.equal(collector.read(cid,'',[]).turnOutput,1839);
  db.prepare('INSERT INTO steps VALUES(?,?)').run(35,14);
  assert.equal(collector.read(cid,'',[]).turnOutput,0);
  db.exec('DELETE FROM gen_metadata WHERE idx=1; DELETE FROM steps WHERE idx=35;');
  assert.equal(collector.read(cid,'',[]).turnOutput,839);
  assert.equal(collector.read('22222222-2222-2222-2222-222222222222','',[]).hasData,false);
  db.close(); fs.rmSync(dir,{recursive:true});
});
