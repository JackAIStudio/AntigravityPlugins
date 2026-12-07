// Called inside the Antigravity renderer. All host names below are from the
// 2.38.0 classic UI bundle. Refuse an unfamiliar build before installing hooks.
export function installConversationOrder(host, model) {
  const key = '__antigravityConvoOrderV1';
  if (host[key]) return;
  if (host.top !== host || !['localhost', '127.0.0.1'].includes(host.location.hostname)) return;
  const config = host.__APP_CONFIG__;
  if (config?.productName !== 'antigravity' || config.appVersion !== '2.38.0') return;
  const native = { sidebar: host.iVd, list: host.vTd, drag: host.JUd, menu: host.WTd };
  const matches = (fn, tokens) => typeof fn === 'function' && tokens.every(token => String(fn).includes(token));
  if (!matches(native.sidebar, ['=vTd(', '=JUd(', 'isConversationSortLocked']) ||
      !matches(native.list, ['flatItems:', 'pinnedWorkspaces:', 'togglePagination:']) ||
      !matches(native.drag, ['reorderMainConversations:', 'isMainSortLocked:']) ||
      !matches(native.menu, ['filter-sort-by', 'customize-sidebar-menu']) ||
      typeof host.Id !== 'function' || !host.React?.useSyncExternalStore) return;

  const React = host.React;
  const Context = React.createContext(null);
  const prefix = 'antigravity-convo-order.v1.';
  const modeKey = prefix + 'mode';
  const groupKey = id => prefix + 'group.' + encodeURIComponent(id);
  let enabled = true;
  let frame = null;
  let mounted = 0;
  const stores = new Map();

  function preferences(storage) {
    if (stores.has(storage)) return stores.get(storage);
    const listeners = new Set();
    const cache = new Map();
    let revision = 0;
    function notify() {
      revision++;
      for (const listener of listeners) listener();
    }
    const subscription = storage.onDidChange(changes => {
      if (Object.keys(changes).some(name => name.startsWith(prefix))) notify();
    });
    const prefs = {
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      snapshot: () => revision,
      manual: () => enabled && storage.get(modeKey) === 'manual',
      setMode(value) {
        if (enabled && ['recent', 'manual'].includes(value) && value !== (prefs.manual() ? 'manual' : 'recent')) {
          storage.store(modeKey, value);
        }
      },
      order(id) {
        const raw = storage.get(groupKey(id));
        const prior = cache.get(id);
        if (prior && prior.raw === raw) return prior.ids;
        const ids = model.readOrder(raw);
        cache.set(id, { raw, ids });
        return ids;
      },
      write(id, ids) {
        if (!prefs.manual() || ids === prefs.order(id)) return;
        storage.store(groupKey(id), JSON.stringify(ids));
      },
      stop() {
        subscription?.dispose?.();
        if (typeof subscription === 'function') subscription();
        notify();
      },
    };
    stores.set(storage, prefs);
    return prefs;
  }

  // This is a separate React component type. Installing or removing the
  // plugin never changes the hook sequence of an already-mounted native view.
  function ProjectSidebar(props) {
    const storage = host.Id().core.storageService;
    const prefs = React.useMemo(() => preferences(storage), [storage]);
    const revision = React.useSyncExternalStore(prefs.subscribe, prefs.snapshot);
    const current = { prefs, manual: prefs.manual(), projectList: false, groups: null };
    const previous = frame;
    let tree;
    frame = current;
    try { tree = native.sidebar(props); } finally { frame = previous; }
    React.useEffect(() => {
      mounted++;
      return () => { mounted--; };
    }, []);
    React.useEffect(() => {
      if (!current.manual || !current.groups || !prefs.manual()) return;
      for (const group of current.groups) {
        const saved = prefs.order(group.id);
        const ids = group.items.map(item => item.cascadeId);
        prefs.write(group.id, model.includeNew(saved, ids));
      }
    }, [prefs, revision, current.groups, current.manual]);
    const context = React.useMemo(() => ({ prefs, revision }), [prefs, revision]);
    return React.createElement(Context.Provider, { value: context }, tree);
  }

  function sidebar(props) {
    return React.createElement(enabled && (props.surface ?? 'sidebar') === 'sidebar' ? ProjectSidebar : native.sidebar, props);
  }

  function list(options) {
    const result = native.list(options);
    const active = frame;
    if (!enabled || !active || options.groupBy !== 'project' || options.archivedOnly) return result;
    active.projectList = true;
    active.groups = result.groups;
    // Memoize the linear projection during the host's pointer-move renders.
    const revision = active.prefs.snapshot();
    const old = active.prefs.projection;
    if (!active.manual) return result;
    if (old && old.revision === revision && old.groups === result.groups && old.rows === result.flatItems) {
      return { ...result, groups: old.output.groups, flatItems: old.output.flatItems };
    }
    const output = model.projectRows(result, active.prefs.order);
    active.prefs.projection = { revision, groups: result.groups, rows: result.flatItems, output };
    return output;
  }

  function drag(options) {
    const active = frame;
    if (!enabled || !active?.manual || !active.projectList || !options.isMainSortLocked) return native.drag(options);
    // Native drag handles hit-testing, the preview, auto-scroll, keyboard
    // moves, pinning and dropping on the composer. Only a same-list commit
    // has both the source and its neighbour in one ordinary resolved group.
    function reorder(ids, moved) {
      if (!active.prefs.manual()) return;
      const group = options.resolvedGroups.find(entry => entry.items.some(item => item.cascadeId === moved));
      if (!group) return;
      const saved = active.prefs.order(group.id);
      const next = model.move(saved, group.items.map(item => item.cascadeId), ids, moved);
      active.prefs.write(group.id, next);
    }
    return native.drag({ ...options, sortBy: 'custom', isMainSortLocked: false, reorderMainConversations: reorder });
  }

  // Clone the native submenu template so focus, keyboard navigation, sizing,
  // checkmarks and dismissal follow Customize Sidebar in both light and dark.
  function extendMenu(node, prefs) {
    if (!React.isValidElement(node)) return node;
    const children = node.props.children;
    if (!children) return node;
    const items = Array.isArray(children) ? children : [children];
    const next = [];
    let changed = false;
    for (const child of items) {
      const parts = child?.props?.children;
      if (Array.isArray(parts) && parts[0]?.props?.['data-testid'] === 'filter-sort-by' &&
          parts[1]?.props?.children?.props?.children?.[0]) {
        const [trigger, popup] = parts;
        const group = popup.props.children;
        const option = group.props.children[0];
        const value = prefs.manual() ? 'manual' : 'recent';
        const label = value === 'manual' ? '手动排序' : '最近更新';
        const triggerChildren = trigger.props.children;
        const entry = React.cloneElement(child, { key: 'ag-convo-order', title: '会话排序' },
          React.cloneElement(trigger, { 'data-testid': 'ag-convo-order-menu' },
            React.cloneElement(triggerChildren[0], {}, '会话排序'), React.cloneElement(triggerChildren[1], {}, label)),
          React.cloneElement(popup, {}, React.cloneElement(group, { value, onValueChange: prefs.setMode },
            ...[['recent', '最近更新'], ['manual', '手动排序']].map(([id, text]) =>
              React.cloneElement(option, { key: id, value: id, 'data-testid': 'ag-convo-order-' + id }, text)))));
        next.push(child, entry);
        changed = true;
      } else {
        const nested = extendMenu(child, prefs);
        next.push(nested);
        changed ||= nested !== child;
      }
    }
    return changed ? React.cloneElement(node, {}, ...next) : node;
  }

  function menu(props) {
    const prefs = React.useContext(Context)?.prefs;
    const result = native.menu(props);
    if (!enabled || !prefs || props.groupBy !== 'project' || props.archivedOnly || props.inboxMode?.enabled) return result;
    return extendMenu(result, prefs);
  }

  // In 2.38 the sidebar remains mounted even while its panel is hidden.
  // Repaint its native owner once on attach/detach. Its transient overflow
  // state is a pair of booleans. Preserve both values and the scroll position.
  function refreshMountedSidebar() {
    for (const nav of host.document.querySelectorAll('[role="navigation"][aria-label="Sidebar"]')) {
      const fiberKey = Object.keys(nav).find(name => name.startsWith('__reactFiber$'));
      let owner = nav[fiberKey];
      while (owner && owner.type !== host.qVd) owner = owner.return;
      for (let hook = owner?.memoizedState; hook; hook = hook.next) {
        const state = hook.memoizedState;
        if (typeof state?.top === 'boolean' && typeof state.bottom === 'boolean' &&
            Object.keys(state).length === 2 && typeof hook.queue?.dispatch === 'function') {
          hook.queue.dispatch(previous => ({ ...previous }));
          break;
        }
      }
    }
  }

  const hooks = [['iVd', sidebar, native.sidebar], ['vTd', list, native.list], ['JUd', drag, native.drag], ['WTd', menu, native.menu]];
  for (const [name, replacement] of hooks) host[name] = replacement;
  host[key] = {
    inspect: () => ({ version: '1.0.0', mounted, active: enabled }),
    remove() {
      enabled = false;
      for (const [name, replacement, original] of hooks) if (host[name] === replacement) host[name] = original;
      for (const prefs of stores.values()) prefs.stop();
      stores.clear();
      delete host[key];
      refreshMountedSidebar();
    },
  };
  refreshMountedSidebar();
}
