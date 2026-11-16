import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuotaSummary, QuotaCache } from './quotas.mjs';

const hub = { pid: 100, httpPort: 60000 };
const fixture = () => ({ response: { groups: [
  { name: 'Gemini Models', buckets: [
    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: .97530824, resetTime: '2026-11-23T00:48:07Z' },
    { bucketId: 'gemini-5h', window: '5h', remainingFraction: .9928943, resetTime: '2026-11-16T21:09:10Z' },
  ] },
  { name: 'Claude and GPT models', buckets: [
    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1, resetTime: '2026-11-23T16:41:18Z' },
    { bucketId: '3p-5h', window: '5h', remainingFraction: 1, resetTime: '2026-11-16T21:41:18Z' },
  ] },
] } });

test('keeps the four independent quotas and each reset time', () => {
  const [gemini, third] = parseQuotaSummary(fixture());
  assert.equal(gemini.weekly.remainingFraction,.97530824);
  assert.equal(gemini.fiveHour.remainingFraction,.9928943);
  assert.equal(third.weekly.remainingFraction,1); assert.equal(third.fiveHour.remainingFraction,1);
  assert.equal(gemini.weekly.resetTime,'2026-11-23T00:48:07Z');
  assert.notEqual(gemini.weekly.resetTime,gemini.fiveHour.resetTime);
});
test('missing group stays unknown rather than becoming 100%', () => {
  const f=fixture(); f.response.groups.pop();
  assert.equal(parseQuotaSummary(f)[1].weekly,null);
});
test('exhausted proto3 buckets include both explicit and omitted zero', () => {
  const f=fixture(); f.response.groups[0].buckets[0].remainingFraction=0;
  delete f.response.groups[0].buckets[1].remainingFraction;
  const [g]=parseQuotaSummary(f);
  assert.equal(g.weekly.remainingFraction,0); assert.equal(g.fiveHour.remainingFraction,0);
});
test('incomplete, malformed and disabled buckets are not presented as usable quota', () => {
  const f=fixture();
  f.response.groups[0].buckets[0]={bucketId:'gemini-weekly'};
  f.response.groups[0].buckets[1].remainingFraction='invalid';
  f.response.groups[1].buckets[0].disabled=true;
  const [g,t]=parseQuotaSummary(f);
  assert.equal(g.weekly.remainingFraction,null); assert.equal(g.fiveHour.remainingFraction,null); assert.equal(t.weekly.disabled,true);
  assert.throws(()=>parseQuotaSummary({error:'not signed in'}));
});
test('quota polling is throttled and updates after 30 seconds independently of conversations', async () => {
  let now=1000, calls=0;
  const cache=new QuotaCache(async()=>{calls++; const f=fixture();f.response.groups[0].buckets[0].remainingFraction=.9-calls/100;return f;},{now:()=>now});
  await cache.refresh(hub); await cache.refresh(hub); assert.equal(calls,1);
  now+=30000; await cache.refresh(hub); assert.equal(calls,2); assert.equal(cache.read(hub).groups[0].weekly.remainingFraction,.88);
});
test('temporary failures keep the last number but explicitly mark it stale', async () => {
  let now=1000, fail=false;
  const cache=new QuotaCache(async()=>{if(fail)throw new Error('offline');return fixture();},{now:()=>now});
  await cache.refresh(hub);fail=true;now+=30000;await cache.refresh(hub);
  assert.equal(cache.read(hub).stale,true);assert.equal(cache.read(hub).groups[0].weekly.remainingFraction,.97530824);
  fail=false;now+=30000;await cache.refresh(hub);assert.equal(cache.read(hub).stale,false);
});
test('authentication failures and different backends do not reuse an old account balance', async () => {
  let now=1000, fail=false;
  const cache=new QuotaCache(async()=>{if(fail){const e=new Error('unauthorized');e.status=401;throw e;}return fixture();},{now:()=>now});
  await cache.refresh(hub);
  assert.equal(cache.read({pid:101,httpPort:60001}).groups[0].weekly,null);
  fail=true;now+=30000;await cache.refresh(hub);assert.equal(cache.read(hub).groups[0].weekly,null);
});
test('a slow quota request does not create overlapping poll requests', async () => {
  let resolve, calls=0;
  const cache=new QuotaCache(()=>{calls++;return new Promise(r=>{resolve=r;});});
  const first=cache.refresh(hub); await cache.refresh(hub);assert.equal(calls,1);
  resolve(fixture());await first;assert.equal(cache.read(hub).stale,false);
});
