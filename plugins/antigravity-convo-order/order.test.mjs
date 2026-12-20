import assert from 'node:assert/strict';
import test from 'node:test';
import { installConversationOrder } from './client.mjs';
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

test('groups 滞后缺少最新会话或漏掉分组时，projectRows 绝不丢弃可见会话且新会话置顶', () => {
  const staleList = {
    groups: [{ id: 'standalone', items: items('b', 'a') }],
    flatItems: [
      row('newest', 'standalone'),
      row('b', 'standalone'),
      row('a', 'standalone'),
    ],
  };
  const projected = model.projectRows(staleList, () => ['a', 'b'], () => true);
  assert.deepEqual(
    projected.flatItems.map(r => r.cascadeId),
    ['newest', 'a', 'b']
  );

  const missingGroupList = {
    groups: [],
    flatItems: [
      row('p1', 'project-a'),
      row('p2', 'project-a'),
    ],
  };
  const projectedMissing = model.projectRows(missingGroupList, () => ['p2', 'p1'], () => true);
  assert.deepEqual(
    projectedMissing.flatItems.map(r => r.cascadeId),
    ['p2', 'p1']
  );
});

test('client 宿主 Fiber 查找跳过自身包装组件并在宿主重挂后自动失效缓存，新会话不会消失', () => {
  const storeMap = new Map([
    ['antigravity-convo-order.v1.mode.standalone', 'manual'],
    ['antigravity-convo-order.v1.group.standalone', JSON.stringify(['old-1', 'old-2'])],
  ]);
  const listeners = new Set();
  const storageService = {
    get: key => storeMap.get(key),
    store: (key, val) => {
      storeMap.set(key, val);
      for (const fn of listeners) fn({ [key]: val });
    },
    onDidChange: fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  const makeHookChain = states => {
    let head = null;
    let tail = null;
    for (const s of states) {
      const node = { memoizedState: s, next: null };
      if (!head) head = node;
      else tail.next = node;
      tail = node;
    }
    return head;
  };

  function makeFakeReact() {
    let slots = [];
    let cursor = 0;
    const effects = [];
    const layoutEffects = [];
    const React = {
      Fragment: Symbol.for('react.fragment'),
      createElement(type, props, ...children) {
        return { type, props: props || {}, children };
      },
      useMemo(factory, deps) {
        const idx = cursor++;
        const prev = slots[idx];
        if (prev && prev.deps && deps && prev.deps.length === deps.length && prev.deps.every((d, i) => Object.is(d, deps[i]))) {
          return prev.value;
        }
        const value = factory();
        slots[idx] = { value, deps };
        return value;
      },
      useCallback(fn, deps) {
        return React.useMemo(() => fn, deps);
      },
      useRef(init) {
        const idx = cursor++;
        if (!slots[idx]) slots[idx] = { current: init };
        return slots[idx];
      },
      useState(init) {
        const idx = cursor++;
        if (!slots[idx]) slots[idx] = { value: typeof init === 'function' ? init() : init };
        const set = next => {
          slots[idx].value = typeof next === 'function' ? next(slots[idx].value) : next;
        };
        return [slots[idx].value, set];
      },
      useSyncExternalStore(_sub, getSnap) {
        return getSnap();
      },
      useEffect(fn) {
        effects.push(fn);
      },
      useLayoutEffect(fn) {
        layoutEffects.push(fn);
      },
      renderComponent(Comp, props) {
        cursor = 0;
        effects.length = 0;
        layoutEffects.length = 0;
        const out = Comp(props);
        while (layoutEffects.length) layoutEffects.shift()();
        while (effects.length) effects.shift()();
        return out;
      },
    };
    return React;
  }

  const React = makeFakeReact();
  const listDom = {};
  const navDom = {};
  const host = {
    location: { hostname: '127.0.0.1' },
    __APP_CONFIG__: { productName: 'antigravity', appVersion: '2.41.1' },
    React,
    document: {
      head: { append() {} },
      body: { append() {} },
      createElement: () => ({ id: '', textContent: '', isConnected: false, setAttribute() {}, remove() {} }),
      querySelector: sel => {
        if (sel.includes('conversation-list-sidebar')) return listDom;
        if (sel.includes('aria-label="Sidebar"')) return navDom;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: cb => cb(),
    cancelAnimationFrame() {},
  };
  host.top = host;

  installConversationOrder(host, model);

  // Build Fiber tree: listDom -> VirtualList -> SelfWrapper (with STALE groups missing newest!) -> 9 layers -> HostSidebar (fresh) -> StorageProvider
  const staleGroups = [{ id: 'standalone', items: items('old-2', 'old-1') }];
  const freshGroupsV1 = [
    { id: 'proj-1', items: items('p1', 'p2') },
    { id: 'standalone', items: items('new-1', 'old-2', 'old-1') },
  ];
  const flatItemsV1 = [
    row('new-1', 'standalone'),
    row('old-2', 'standalone'),
    row('old-1', 'standalone'),
  ];

  const storageFiber = {
    type: function StorageProvider() {},
    memoizedProps: { value: { core: { storageService } } },
    return: null,
  };
  navDom.__reactFiber$test = storageFiber;

  function HostSidebar() {}
  const hostFiberV1 = {
    type: HostSidebar,
    memoizedState: makeHookChain([
      [freshGroupsV1, []],
      [flatItemsV1, [freshGroupsV1]],
    ]),
    return: storageFiber,
  };

  let cur = hostFiberV1;
  for (let i = 0; i < 9; i++) {
    cur = { type: 'div', return: cur };
  }

  // Simulate an older/self wrapper fiber sitting at depth 3 with stale groups AND matching flatItems!
  function AntigravityConvoOrderList() {}
  AntigravityConvoOrderList.displayName = 'AntigravityConvoOrderList';
  const selfWrapperFiber = {
    type: AntigravityConvoOrderList,
    memoizedState: makeHookChain([
      [staleGroups, []],
      [flatItemsV1, []],
    ]),
    return: cur,
  };
  const virtualListFiber = { type: function NativeVirtualList() {}, return: selfWrapperFiber };
  listDom.__reactFiber$test = { type: 'div', return: virtualListFiber };

  const OrigList = () => null;
  const el1 = host.React.createElement(OrigList, {
    items: flatItemsV1,
    surface: 'sidebar',
    subtitleContext: { groupBy: 'project' },
    onTogglePagination: () => {},
    customHeaderRenderer: () => null,
    getItemProps: () => ({}),
  });
  const rendered1 = React.renderComponent(el1.type, el1.props);
  assert.deepEqual(
    rendered1.props.items.map(r => r.cascadeId),
    ['new-1', 'old-1', 'old-2']
  );
  const info1 = host.__antigravityConvoOrderV1.inspect();
  assert.equal(info1.ownerFound, true);
  assert.equal(info1.ownerComplete, true);
  assert.equal(info1.managedGroupCount, 2);

  // Now simulate HostSidebar remounting with a brand new fiber and a brand new conversation new-2.
  const freshGroupsV2 = [
    { id: 'proj-1', items: items('p1', 'p2') },
    { id: 'standalone', items: items('new-2', 'new-1', 'old-2', 'old-1') },
  ];
  const flatItemsV2 = [
    row('new-2', 'standalone'),
    row('new-1', 'standalone'),
    row('old-2', 'standalone'),
    row('old-1', 'standalone'),
  ];
  const hostFiberV2 = {
    type: HostSidebar,
    memoizedState: makeHookChain([
      [freshGroupsV2, []],
      [flatItemsV2, [freshGroupsV2]],
    ]),
    return: storageFiber,
  };
  let cur2 = hostFiberV2;
  for (let i = 0; i < 9; i++) {
    cur2 = { type: 'div', return: cur2 };
  }
  selfWrapperFiber.return = cur2;

  const el2 = host.React.createElement(OrigList, {
    items: flatItemsV2,
    surface: 'sidebar',
    subtitleContext: { groupBy: 'project' },
    onTogglePagination: () => {},
    customHeaderRenderer: () => null,
    getItemProps: () => ({}),
  });
  const rendered2 = React.renderComponent(el2.type, el2.props);
  assert.deepEqual(
    rendered2.props.items.map(r => r.cascadeId),
    ['new-2', 'new-1', 'old-1', 'old-2']
  );

  host.__antigravityConvoOrderV1.remove();
});
