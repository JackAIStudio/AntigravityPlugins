import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NotificationDedupArbiter,
  buildNotificationKeys,
  extractCascadeIdFromLocation,
  extractCascadeIdFromOptions,
  isSupported,
} from './notification-dedup.mjs';

const CASCADE_A = '4252c34b-a08f-4f40-b20b-88e6986f349c';
const CASCADE_B = '21188191-1518-4697-85ec-5fc03afdcce0';

test('版本支持与 URL / 通知选项会话 ID 解析', () => {
  assert.equal(isSupported('2.42.0'), true);
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.31.9'), false);

  assert.equal(extractCascadeIdFromLocation(`/c/${CASCADE_A}`), CASCADE_A);
  assert.equal(extractCascadeIdFromLocation('/', `#/c/${CASCADE_B}?tab=1`), CASCADE_B);
  assert.equal(extractCascadeIdFromLocation('/settings'), '');

  assert.equal(
    extractCascadeIdFromOptions({ id: `agent-finished-${CASCADE_A}-12`, title: 'Antigravity' }),
    CASCADE_A,
  );
  assert.equal(
    extractCascadeIdFromOptions({ id: `8${CASCADE_B}`, payload: {} }),
    CASCADE_B,
  );
  assert.equal(
    extractCascadeIdFromOptions({ id: 'custom-1', payload: { cascadeId: CASCADE_A.toUpperCase() } }),
    CASCADE_A,
  );
});

test('3 个窗口同一毫秒并发发送同一会话完成通知时严格只放行 1 次', () => {
  const arbiter = new NotificationDedupArbiter();
  const now = 1_700_000_000_000;
  const options = {
    id: `agent-finished-${CASCADE_B}-7`,
    title: 'Antigravity',
    body: 'Agent finished: 排查通知问题',
    payload: { cascadeId: CASCADE_B, type: 'request_action' },
  };
  const windows = [
    { windowId: 'w1', visible: true, focused: true, cascadeId: CASCADE_A },
    { windowId: 'w2', visible: true, focused: false, cascadeId: CASCADE_B },
    { windowId: 'w3', visible: true, focused: false, cascadeId: '' },
  ];

  // 模拟多窗口并发进入第一阶段同步抢锁
  const r1 = arbiter.reserveNotification({ options, now });
  const r2 = arbiter.reserveNotification({ options, now: now + 1 });
  const r3 = arbiter.reserveNotification({ options, now: now + 5 });

  assert.equal(r1.reserved, true);
  assert.equal(r2.reserved, false);
  assert.equal(r2.allow, false);
  assert.equal(r2.reason, 'duplicate');
  assert.equal(r3.reserved, false);
  assert.equal(r3.allow, false);
  assert.equal(r3.reason, 'duplicate');

  // 窗口 w1 聚焦的是 CASCADE_A，而完成的是后台 CUA 窗口的 CASCADE_B，应正常放行 1 次
  const final1 = arbiter.finalizeNotification(r1, { activeWindows: windows, now: now + 3 });
  assert.equal(final1.allow, true);
  assert.equal(final1.reason, 'winner');

  const stats = arbiter.stats();
  assert.equal(stats.allowedNotifications, 1);
  assert.equal(stats.suppressedDuplicates, 2);
  assert.equal(stats.suppressedFocused, 0);
});

test('当任意聚焦窗口正在查看同一会话时，自动抑制后台窗口替该会话弹通知与播音效', () => {
  const arbiter = new NotificationDedupArbiter();
  const now = 1_700_000_010_000;
  const options = {
    id: `agent-finished-${CASCADE_A}-3`,
    title: 'Antigravity',
    body: 'Agent finished: 当前正在看的对话',
    payload: { cascadeId: CASCADE_A, type: 'request_action' },
  };
  const windows = [
    { windowId: 'w1', visible: true, focused: true, cascadeId: CASCADE_A },
    { windowId: 'w2', visible: true, focused: false, cascadeId: CASCADE_B },
    { windowId: 'w3', visible: true, focused: false, cascadeId: '' },
  ];

  // w1 原生不会发，后台 w2 和 w3 同时发来
  const r2 = arbiter.reserveNotification({ options, now });
  const r3 = arbiter.reserveNotification({ options, now: now + 2 });
  assert.equal(r2.reserved, true);
  assert.equal(r3.allow, false);
  assert.equal(r3.reason, 'duplicate');

  const d2 = arbiter.finalizeNotification(r2, { activeWindows: windows, now: now + 3 });
  assert.equal(d2.allow, false);
  assert.equal(d2.reason, 'focused_in_window');

  // 紧随其后的后台窗口提示音也应一并抑制
  const s2 = arbiter.acquireSound({ soundFile: '/sounds/done.mp3', cascadeId: CASCADE_A, activeWindows: windows, now: now + 25 });
  const s3 = arbiter.acquireSound({ soundFile: '/sounds/done.mp3', cascadeId: CASCADE_A, activeWindows: windows, now: now + 26 });
  assert.equal(s2.allow, false);
  assert.equal(s2.reason, 'focused_in_window');
  assert.equal(s3.allow, false);

  assert.equal(arbiter.stats().allowedNotifications, 0);
  assert.equal(arbiter.stats().suppressedFocused, 1);
  assert.equal(arbiter.stats().suppressedDuplicates, 1);
  assert.equal(arbiter.stats().allowedSounds, 0);
  assert.equal(arbiter.stats().suppressedSounds, 2);
});

test('同一会话完成瞬间标题被改名或无 ID 同标题正文并发时只弹 1 次，下一轮新回复正常再弹', () => {
  const arbiter = new NotificationDedupArbiter();
  const t0 = 1_700_000_020_000;

  const first = arbiter.acquireNotification({
    options: {
      id: `agent-finished-${CASCADE_B}-10`,
      title: 'Antigravity',
      body: 'Agent finished: Old English Title',
      payload: { cascadeId: CASCADE_B },
    },
    now: t0,
  });
  assert.equal(first.allow, true);

  // 1.5 秒内标题被改名后即使带不同 stepCount 或无 id 也应合并防抖
  const renamedSoon = arbiter.acquireNotification({
    options: {
      id: `agent-finished-${CASCADE_B}-11`,
      title: 'Antigravity',
      body: 'Agent finished: 新的中文标题',
      payload: { cascadeId: CASCADE_B },
    },
    now: t0 + 1500,
  });
  assert.equal(renamedSoon.allow, false);
  assert.equal(renamedSoon.reason, 'duplicate');

  // 5 秒后下一轮真正的新消息完成（stepCount=12），应正常弹出
  const nextTurn = arbiter.acquireNotification({
    options: {
      id: `agent-finished-${CASCADE_B}-12`,
      title: 'Antigravity',
      body: 'Agent finished: 新的中文标题',
      payload: { cascadeId: CASCADE_B },
    },
    now: t0 + 5000,
  });
  assert.equal(nextTurn.allow, true);

  // 无 ID 仅标题正文一致的多窗口通知去重
  const noId1 = arbiter.acquireNotification({
    options: { title: 'Antigravity', body: 'Remote session connected' },
    now: t0 + 6000,
  });
  const noId2 = arbiter.acquireNotification({
    options: { title: 'Antigravity', body: 'Remote session connected' },
    now: t0 + 6010,
  });
  assert.equal(noId1.allow, true);
  assert.equal(noId2.allow, false);
  assert.ok(buildNotificationKeys({ title: 'T', body: 'B' }).length >= 1);
});

test('多窗口并发播放提示音只响 1 次，超过防抖窗口恢复正常', () => {
  const arbiter = new NotificationDedupArbiter();
  const t0 = 1_700_000_030_000;

  const s1 = arbiter.acquireSound({ soundFile: 'done.ogg', cascadeId: CASCADE_B, now: t0 });
  const s2 = arbiter.acquireSound({ soundFile: 'done.ogg', cascadeId: CASCADE_B, now: t0 + 5 });
  const s3 = arbiter.acquireSound({ soundFile: 'done.ogg', cascadeId: CASCADE_B, now: t0 + 3000 });

  assert.equal(s1.allow, true);
  assert.equal(s2.allow, false);
  assert.equal(s2.reason, 'duplicate');
  assert.equal(s3.allow, true);
});
