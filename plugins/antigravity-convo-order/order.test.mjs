import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrderModel } from './order.mjs';
import { isSupported, parseVersion } from './runtime.mjs';

const model = createOrderModel();
const items = (...ids) => ids.map(cascadeId => ({ cascadeId }));
const row = (id, groupId) => ({ type: 'row', id, cascadeId: id, groupId });

test('无效或重复的本地偏好可恢复', () => {
  assert.deepEqual(model.readOrder('{'), []);
  assert.deepEqual(model.readOrder('["a",null,"a","b"]'), ['a', 'b']);
});

test('分区归属判定：standalone 与项目分组托管，置顶与自建分组保持原生', () => {
  assert.equal(model.resolveScope('standalone'), 'standalone');
  assert.equal(model.resolveScope('48ab72d8-d03d-4818-a260-e28967c0f184'), 'projects');
  assert.equal(model.resolveScope('file:///Users/demo/project'), 'projects');
  for (const id of ['pinned', 'all', 'section-coordinator', 'section-team-agents', 'main-section-header', 'convgroup:work', '']) {
    assert.equal(model.resolveScope(id), null);
  }
});

test('分区模式独立读取，且在未写入新键时自动继承旧版全局模式', () => {
  const legacyManual = new Map([['mode', 'manual']]);
  assert.equal(model.readScopeMode(k => legacyManual.get(k), 'standalone'), 'manual');
  assert.equal(model.readScopeMode(k => legacyManual.get(k), 'projects'), 'manual');

  const split = new Map([['mode', 'manual'], ['mode.projects', 'recent']]);
  assert.equal(model.readScopeMode(k => split.get(k), 'standalone'), 'manual');
  assert.equal(model.readScopeMode(k => split.get(k), 'projects'), 'recent');

  const empty = new Map();
  assert.equal(model.readScopeMode(k => empty.get(k), 'standalone'), 'recent');
  assert.equal(model.readScopeMode(k => empty.get(k), 'projects'), 'recent');
});

test('新会话在顶部，已保存会话的更新时间变化不会改变顺序', () => {
  const saved = ['b', 'a'];
  assert.deepEqual(model.includeNew(saved, ['a', 'c', 'b']), ['c', 'b', 'a']);
  assert.equal(model.includeNew(saved, ['a', 'b']), saved);
});

test('展开后拖到首位的旧会话在收起和重载后仍然可见', () => {
  const list = {
    groups: [{ id: 'project', items: items('a', 'b', 'c', 'd') }],
    flatItems: [row('a', 'project'), row('b', 'project'), { type: 'show-more', groupId: 'project' }],
  };
  const saved = model.move(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'], 'd');
  const projected = model.projectRows(list, () => model.readOrder(JSON.stringify(saved)));
  assert.deepEqual(projected.groups[0].items, items('d', 'a', 'b', 'c'));
  assert.deepEqual(projected.flatItems, [row('d', 'project'), row('a', 'project'), list.flatItems[2]]);
});

test('拖动筛选后的行只移动所选会话，隐藏和已归档的 ID 保留相对位置', () => {
  const all = ['a', 'hidden', 'b', 'archived', 'c', 'd'];
  const next = model.move(all, ['a', 'b', 'c', 'd'], ['a', 'c', 'b', 'd'], 'c');
  assert.deepEqual(next, ['a', 'c', 'hidden', 'b', 'archived', 'd']);
  assert.equal(model.move(next, ['a', 'b', 'c', 'd'], ['a', 'c', 'b', 'd'], 'c'), next);
});

test('跨项目、置顶、无相邻行均不写入组内排序', () => {
  const s = ['a', 'b'];
  for (const [drop, id] of [[['x', 'a'], 'x'], [['x', 'a'], 'a'], [['a'], 'a'], [['a', 'b'], 'x']]) {
    assert.equal(model.move(s, s, drop, id), s);
  }
});

test('分区独立开关只对开启手动排序的分区投影顺序，不影响另一分区与原生分组', () => {
  const list = {
    groups: [{ id: 'P', items: items('a', 'b') }, { id: 'standalone', items: items('x', 'y') }],
    flatItems: [
      row('p', 'pinned'),
      row('c', 'convgroup:work'),
      { ...row('p2', 'pinned'), folderId: 'P' },
      row('a', 'P'),
      row('b', 'P'),
      row('x', 'standalone'),
      row('y', 'standalone'),
    ],
  };
  const orders = { P: ['b', 'a'], standalone: ['y', 'x'] };

  const both = model.projectRows(list, id => orders[id]);
  assert.deepEqual(both.flatItems.map(r => r.cascadeId), ['p', 'c', 'p2', 'b', 'a', 'y', 'x']);
  assert.deepEqual(list.flatItems.map(r => r.cascadeId), ['p', 'c', 'p2', 'a', 'b', 'x', 'y']);

  const standaloneOnly = model.projectRows(list, id => orders[id], id => id === 'standalone');
  assert.deepEqual(standaloneOnly.flatItems.map(r => r.cascadeId), ['p', 'c', 'p2', 'a', 'b', 'y', 'x']);

  const projectsOnly = model.projectRows(list, id => orders[id], id => id !== 'standalone');
  assert.deepEqual(projectsOnly.flatItems.map(r => r.cascadeId), ['p', 'c', 'p2', 'b', 'a', 'x', 'y']);

  assert.equal(model.projectRows(list, () => []), list);
});

test('静态槽位区间映射满足单调无抖动，拖入槽位 1 内部始终保持目标为 1', () => {
  const slots = [
    { index: 0, top: 100, height: 34 },
    { index: 1, top: 134, height: 34 },
    { index: 2, top: 168, height: 34 },
  ];
  assert.equal(model.computeDropSlot(slots, 80), 0);
  assert.equal(model.computeDropSlot(slots, 120), 0);
  assert.equal(model.computeDropSlot(slots, 134), 1);
  assert.equal(model.computeDropSlot(slots, 155), 1);
  assert.equal(model.computeDropSlot(slots, 167.9), 1);
  assert.equal(model.computeDropSlot(slots, 168), 2);
  assert.equal(model.computeDropSlot(slots, 240), 2);
  assert.equal(model.computeDropSlot([], 120), null);
});

test('拖拽预览仅重排同组普通行，不改动标题、置顶项目行与其他分组', () => {
  const flatItems = [
    { type: 'header', id: 'header-P' },
    { ...row('pf', 'P'), folderId: 'P' },
    row('a', 'P'),
    row('b', 'P'),
    row('c', 'P'),
    { type: 'show-more', id: 'show-more-P', groupId: 'P' },
    row('x', 'standalone'),
    row('y', 'standalone'),
  ];
  const movedDown = model.previewDragItems(flatItems, 'P', 'a', 2);
  assert.deepEqual(
    movedDown.map(it => it.cascadeId || it.id),
    ['header-P', 'pf', 'b', 'c', 'a', 'show-more-P', 'x', 'y']
  );
  assert.equal(model.previewDragItems(flatItems, 'P', 'a', 0), flatItems);
  assert.equal(model.previewDragItems(flatItems, 'P', 'pf', 1), flatItems);
});

test('版本兼容判定支持 2.38.0 及以上版本', () => {
  assert.deepEqual(parseVersion('2.39.0'), [2, 39, 0]);
  assert.equal(isSupported('2.37.9'), false);
  assert.equal(isSupported('2.38.0'), true);
  assert.equal(isSupported('2.39.0'), true);
  assert.equal(isSupported('2.40.1'), true);
  assert.equal(isSupported('3.0.0'), true);
  assert.equal(isSupported(''), false);
});
