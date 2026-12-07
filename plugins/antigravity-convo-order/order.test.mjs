import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrderModel } from './order.mjs';

const model = createOrderModel();
const items = (...ids) => ids.map(cascadeId => ({ cascadeId }));
const row = (id, groupId) => ({ type: 'row', id, cascadeId: id, groupId });

test('无效或重复的本地偏好可恢复', () => {
  assert.deepEqual(model.readOrder('{'), []);
  assert.deepEqual(model.readOrder('["a",null,"a","b"]'), ['a', 'b']);
});

test('新会话在顶部，已保存会话的更新时间变化不会改变顺序', () => {
  const saved = ['b', 'a'];
  assert.deepEqual(model.includeNew(saved, ['a', 'c', 'b']), ['c', 'b', 'a']);
  assert.equal(model.includeNew(saved, ['a', 'b']), saved);
});

test('展开后拖到首位的旧会话在收起和重载后仍然可见', () => {
  const list = { groups: [{ id: 'project', items: items('a', 'b', 'c', 'd') }],
    flatItems: [row('a', 'project'), row('b', 'project'), { type: 'show-more', groupId: 'project' }] };
  const saved = model.move(['a','b','c','d'], ['a','b','c','d'], ['d','a','b','c'], 'd');
  const projected = model.projectRows(list, () => model.readOrder(JSON.stringify(saved)));
  assert.deepEqual(projected.groups[0].items, items('d','a','b','c'));
  assert.deepEqual(projected.flatItems, [row('d','project'), row('a','project'), list.flatItems[2]]);
});

test('拖动筛选后的行只移动所选会话，隐藏和已归档的 ID 保留相对位置', () => {
  const all = ['a','hidden','b','archived','c','d'];
  const next = model.move(all, ['a','b','c','d'], ['a','c','b','d'], 'c');
  assert.deepEqual(next, ['a','c','hidden','b','archived','d']);
  assert.equal(model.move(next, ['a','b','c','d'], ['a','c','b','d'], 'c'), next);
});

test('跨项目、置顶、无相邻行均不写入组内排序', () => {
  const s = ['a','b'];
  for (const [drop, id] of [[['x','a'],'x'], [['x','a'],'a'], [['a'],'a'], [['a','b'],'x']]) {
    assert.equal(model.move(s, s, drop, id), s);
  }
});

test('项目行、底部独立会话、置顶和自建分组可同时显示', () => {
  const list = { groups: [{id:'P',items:items('a','b')},{id:'standalone',items:items('x','y')}],
    flatItems: [row('p','pinned'), row('c','convgroup:work'), { ...row('p2','pinned'), folderId:'P' },
      row('a','P'),row('b','P'),row('x','standalone'),row('y','standalone')] };
  const orders = {P:['b','a'], standalone:['y','x']};
  const result = model.projectRows(list, id => orders[id]);
  assert.deepEqual(result.flatItems.map(r => r.cascadeId), ['p','c','p2','b','a','y','x']);
  assert.deepEqual(list.flatItems.map(r => r.cascadeId), ['p','c','p2','a','b','x','y']);
  assert.equal(model.projectRows(list, () => []), list);
});
