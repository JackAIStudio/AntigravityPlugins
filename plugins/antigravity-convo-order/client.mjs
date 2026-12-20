// Called inside the Antigravity renderer. Uses semantic React props and DOM
// attributes instead of minified global names so it survives 2.39.0+ updates.
export function installConversationOrder(host, model) {
  const key = '__antigravityConvoOrderV1';
  const VERSION = '2.0.1';
  const BUILD = '2.0.1-1';
  const WRAPPER_DISPLAY_NAME = 'AntigravityConvoOrderList';
  if (host[key]?.build === BUILD) return;
  if (host.top !== host || !['localhost', '127.0.0.1'].includes(host.location.hostname)) return;
  const config = host.__APP_CONFIG__;
  if (config?.productName !== 'antigravity') return;
  if (typeof host.React?.createElement !== 'function' || typeof host.React?.useSyncExternalStore !== 'function') return;
  if (host[key]?.remove) {
    try { host[key].remove(); } catch {}
  }

  const React = host.React;
  const origCreateElement = React.createElement;
  const prefix = 'antigravity-convo-order.v1.';
  const groupKey = id => prefix + 'group.' + encodeURIComponent(id);
  const modeKey = scope => prefix + 'mode.' + scope;
  const STYLE_ID = 'ag-convo-order-style-v2';
  const TOOLTIP_ID = 'ag-convo-order-tooltip-v2';

  let enabled = true;
  let mounted = 0;
  let cachedStorage = null;
  let cachedOwnerFiber = null;
  const wrappedComponents = new WeakMap();
  const stores = new Map();
  const meta = {
    groupBy: null,
    archivedOnly: false,
    inboxMode: false,
    managedGroupCount: 0,
    ownerFound: false,
    ownerComplete: false,
  };
  const lastPointer = { x: 0, y: 0, valid: false };

  // ---- Styles & Floating Tooltip ----
  const styleEl = host.document.createElement('style');
  styleEl.id = STYLE_ID;
  styleEl.textContent = `
    .ag-convo-order-toggle {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      padding: 0;
      border: 0;
      border-radius: 9999px;
      background: transparent;
      color: var(--muted-foreground, #71717a);
      cursor: pointer;
      flex-shrink: 0;
      outline: none;
      opacity: 0.72;
      transition: background-color 140ms ease, color 140ms ease, opacity 140ms ease, transform 100ms ease;
    }
    .group\\/section-header:hover .ag-convo-order-toggle,
    .group\\/section-header:focus-within .ag-convo-order-toggle,
    .ag-convo-order-toggle:hover,
    .ag-convo-order-toggle:focus-visible {
      opacity: 1;
    }
    .ag-convo-order-toggle:hover,
    .ag-convo-order-toggle:focus-visible {
      color: var(--foreground, #18181b);
      background-color: var(--sidebar-secondary, var(--secondary, color-mix(in srgb, currentColor 10%, transparent)));
    }
    .ag-convo-order-toggle:active {
      transform: scale(0.93);
    }
    .ag-convo-order-toggle[data-manual="true"] {
      opacity: 1;
      color: var(--primary, #2563eb);
      background-color: color-mix(in srgb, var(--primary, #2563eb) 14%, transparent);
    }
    .ag-convo-order-toggle[data-manual="true"]:hover,
    .ag-convo-order-toggle[data-manual="true"]:focus-visible {
      color: var(--primary, #2563eb);
      background-color: color-mix(in srgb, var(--primary, #2563eb) 22%, transparent);
    }
    .ag-convo-order-toggle svg {
      width: 14px;
      height: 14px;
      display: block;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    #${TOOLTIP_ID} {
      position: fixed;
      z-index: 9999;
      pointer-events: none;
      padding: 4px 8px;
      border-radius: 6px;
      font: 500 11.5px/1.35 -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif;
      white-space: nowrap;
      color: var(--background, #ffffff);
      background: var(--foreground, #18181b);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16);
      opacity: 0;
      transform: translateY(2px);
      transition: opacity 110ms ease, transform 110ms ease;
    }
    #${TOOLTIP_ID}[data-visible="true"] {
      opacity: 1;
      transform: translateY(0);
    }
  `;

  function ensureStyle() {
    if (enabled && !styleEl.isConnected && host.document.head) {
      host.document.head.append(styleEl);
    }
  }

  const tooltip = (() => {
    let el = null;
    let timer = null;
    let anchor = null;

    function ensureEl() {
      if (!el) {
        el = host.document.createElement('div');
        el.id = TOOLTIP_ID;
        el.setAttribute('role', 'tooltip');
        el.setAttribute('data-visible', 'false');
      }
      if (enabled && !el.isConnected && host.document.body) {
        host.document.body.append(el);
      }
      return el;
    }

    function position(target) {
      if (!el || !target?.isConnected) return;
      const rect = target.getBoundingClientRect();
      const tipRect = el.getBoundingClientRect();
      const sidebar = target.closest('[role="navigation"][aria-label="Sidebar"]');
      const bounds = sidebar ? sidebar.getBoundingClientRect() : { left: 0, right: host.innerWidth };
      const gap = 6;
      const margin = 8;
      const minLeft = Math.max(margin, bounds.left + margin);
      const maxLeft = Math.min(host.innerWidth - tipRect.width - margin, bounds.right - tipRect.width - margin);
      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = maxLeft >= minLeft ? Math.max(minLeft, Math.min(maxLeft, left)) : Math.max(margin, Math.min(host.innerWidth - tipRect.width - margin, left));
      let top = rect.top - tipRect.height - gap;
      if (top < margin) top = rect.bottom + gap;
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    }

    function show(target, text, immediate = false) {
      if (!enabled || !target) return;
      clearTimeout(timer);
      anchor = target;
      const node = ensureEl();
      node.textContent = text;
      const reveal = () => {
        if (!enabled || anchor !== target || !target.isConnected) return;
        position(target);
        node.setAttribute('data-visible', 'true');
      };
      if (immediate) reveal();
      else timer = setTimeout(reveal, 220);
    }

    function hide(target) {
      if (target && anchor && target !== anchor) return;
      clearTimeout(timer);
      anchor = null;
      if (el) el.setAttribute('data-visible', 'false');
    }

    function destroy() {
      clearTimeout(timer);
      anchor = null;
      el?.remove();
      el = null;
    }

    return { show, hide, destroy };
  })();

  function onGlobalPointerTrack(e) {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    lastPointer.valid = true;
  }
  host.addEventListener('pointerdown', onGlobalPointerTrack, true);
  host.addEventListener('pointermove', onGlobalPointerTrack, true);

  // ---- Fiber & Storage Discovery (Zero Minified Symbol Names) ----
  function getFiber(dom) {
    if (!dom) return null;
    const fk = Object.keys(dom).find(name => name.startsWith('__reactFiber$'));
    return fk ? dom[fk] : null;
  }

  function findStorageService() {
    if (cachedStorage) return cachedStorage;
    const nav = host.document.querySelector('[role="navigation"][aria-label="Sidebar"]') ||
      host.document.querySelector('[data-testid="conversation-list-sidebar"]');
    let f = getFiber(nav);
    while (f) {
      const storage = f.memoizedProps?.value?.core?.storageService;
      if (storage && typeof storage.get === 'function' && typeof storage.store === 'function' &&
          typeof storage.onDidChange === 'function') {
        cachedStorage = storage;
        return storage;
      }
      f = f.return;
    }
    return null;
  }

  function isFullGroupsArray(value) {
    if (!Array.isArray(value) || value.length === 0) return false;
    let hasCascadeItems = false;
    for (const g of value) {
      if (!g || typeof g.id !== 'string' || !Array.isArray(g.items)) return false;
      if ('sortMode' in g || g.id === 'pinned' || g.id === 'section-coordinator') return false;
      if (g.items.length > 0) {
        if (!g.items[0] || typeof g.items[0].cascadeId !== 'string') return false;
        hasCascadeItems = true;
      }
    }
    return hasCascadeItems;
  }

  function isOwnWrapperFiber(fiber) {
    const type = fiber?.type;
    if (typeof type !== 'function') return false;
    return Boolean(type.__agConvoOrderWrapper || type.displayName === WRAPPER_DISPLAY_NAME);
  }

  function buildVisibleRowIndex(flatItems) {
    const byGroup = new Map();
    for (const r of flatItems) {
      if (r.type !== 'row' || r.folderId || !model.resolveScope(r.groupId)) continue;
      let set = byGroup.get(r.groupId);
      if (!set) {
        set = new Set();
        byGroup.set(r.groupId, set);
      }
      set.add(r.cascadeId);
    }
    return byGroup;
  }

  function countGroupCoverage(groups, visibleByGroup) {
    if (!visibleByGroup || !visibleByGroup.size) return 0;
    let hit = 0;
    for (const g of groups) {
      const visible = visibleByGroup.get(g.id);
      if (!visible) continue;
      for (const it of g.items) {
        if (visible.has(it.cascadeId)) hit++;
      }
    }
    return hit;
  }

  function readGroupsFromSingleFiber(fiber, flatItems, visibleByGroup) {
    if (!fiber || isOwnWrapperFiber(fiber)) return null;
    let directDepGroups = null;
    let directDepCoverage = -1;
    let directDepScore = -1;
    let best = null;
    let bestCoverage = -1;
    let bestScore = -1;
    let flatMatch = false;

    for (let h = fiber.memoizedState; h; h = h.next) {
      const state = h.memoizedState;
      if (!Array.isArray(state) || state.length !== 2) continue;
      const val = state[0];
      const deps = state[1];

      if (val === flatItems) {
        flatMatch = true;
        if (Array.isArray(deps)) {
          for (const dep of deps) {
            if (!isFullGroupsArray(dep)) continue;
            const coverage = countGroupCoverage(dep, visibleByGroup);
            const itemTotal = dep.reduce((sum, g) => sum + g.items.length, 0);
            const score = dep.length * 100000 + itemTotal;
            if (coverage > directDepCoverage || (coverage === directDepCoverage && score > directDepScore)) {
              directDepGroups = dep;
              directDepCoverage = coverage;
              directDepScore = score;
            }
          }
        }
      }

      if (isFullGroupsArray(val)) {
        const coverage = countGroupCoverage(val, visibleByGroup);
        const itemTotal = val.reduce((sum, g) => sum + g.items.length, 0);
        const score = val.length * 100000 + itemTotal;
        if (coverage > bestCoverage || (coverage === bestCoverage && score > bestScore)) {
          best = val;
          bestCoverage = coverage;
          bestScore = score;
        }
      }
    }

    if (directDepGroups) {
      return { groups: directDepGroups, flatMatch: true, directDep: true, coverage: directDepCoverage };
    }
    return best ? { groups: best, flatMatch, directDep: false, coverage: bestCoverage } : null;
  }

  function walkOwnerCandidates(flatItems, visibleByGroup) {
    const listDom = host.document.querySelector('[data-testid="conversation-list-sidebar"]');
    let f = getFiber(listDom);
    let passedWrapper = false;
    let fallback = null;
    let fallbackCoverage = -1;

    for (let i = 0; i < 40 && f; i++, f = f.return) {
      if (isOwnWrapperFiber(f)) {
        passedWrapper = true;
        continue;
      }
      if (typeof f.type !== 'function') continue;

      const primary = readGroupsFromSingleFiber(f, flatItems, visibleByGroup);
      const alt = readGroupsFromSingleFiber(f.alternate, flatItems, visibleByGroup);
      if (!primary && !alt) continue;

      if (primary?.directDep || alt?.directDep) {
        return { fiber: f, primary, alt, matchedFlat: true };
      }
      if (primary?.flatMatch || alt?.flatMatch) {
        return { fiber: f, primary, alt, matchedFlat: true };
      }
      if (passedWrapper) {
        const cov = Math.max(primary?.coverage ?? -1, alt?.coverage ?? -1);
        if (!fallback || cov > fallbackCoverage) {
          fallback = { fiber: f, primary, alt, matchedFlat: false };
          fallbackCoverage = cov;
        }
      }
    }
    return fallback;
  }

  function resolveOwnerSnapshot(flatItems) {
    const visibleByGroup = buildVisibleRowIndex(flatItems);
    if (cachedOwnerFiber && !isOwnWrapperFiber(cachedOwnerFiber)) {
      const primary = readGroupsFromSingleFiber(cachedOwnerFiber, flatItems, visibleByGroup);
      const alt = readGroupsFromSingleFiber(cachedOwnerFiber.alternate, flatItems, visibleByGroup);
      if (primary?.flatMatch || alt?.flatMatch) {
        return { fiber: cachedOwnerFiber, primary, alt, matchedFlat: true };
      }
    }
    const found = walkOwnerCandidates(flatItems, visibleByGroup);
    if (found) {
      cachedOwnerFiber = found.fiber;
      return found;
    }
    cachedOwnerFiber = null;
    return null;
  }

  function deriveGroupsFromFlatItems(flatItems) {
    const map = new Map();
    for (const row of flatItems) {
      if (row.type !== 'row' || row.folderId || !model.resolveScope(row.groupId)) continue;
      let list = map.get(row.groupId);
      if (!list) {
        list = [];
        map.set(row.groupId, list);
      }
      list.push({ cascadeId: row.cascadeId });
    }
    return [...map.entries()].map(([id, items]) => ({ id, items }));
  }

  function pickGroupsFromSnapshot(snapshot) {
    if (!snapshot) return null;
    const { primary, alt } = snapshot;
    if (primary?.directDep && !alt?.directDep) return primary.groups;
    if (alt?.directDep && !primary?.directDep) return alt.groups;
    if (primary?.flatMatch && !alt?.flatMatch) return primary.groups;
    if (alt?.flatMatch && !primary?.flatMatch) return alt.groups;
    if (primary && alt) {
      return alt.coverage > primary.coverage ? alt.groups : primary.groups;
    }
    return primary?.groups || alt?.groups || null;
  }

  function resolveFullGroups(flatItems) {
    const snapshot = resolveOwnerSnapshot(flatItems);
    const groups = pickGroupsFromSnapshot(snapshot);
    if (groups) {
      return { groups, complete: Boolean(snapshot?.matchedFlat), fromOwner: true };
    }
    return { groups: deriveGroupsFromFlatItems(flatItems), complete: false, fromOwner: false };
  }

  function syncNativeDragRowIds(nativeFlatItems, projectedFlatItems) {
    const owner = resolveOwnerSnapshot(nativeFlatItems)?.fiber;
    if (!owner) return;
    const nativeIds = [];
    const nativeSet = new Set();
    for (const it of nativeFlatItems) {
      if (it.type === 'row') {
        nativeIds.push(it.cascadeId);
        nativeSet.add(it.cascadeId);
      }
    }
    if (!nativeIds.length) return;
    const missing = [];
    for (const it of projectedFlatItems) {
      if (it.type === 'row' && !nativeSet.has(it.cascadeId)) {
        nativeSet.add(it.cascadeId);
        missing.push(it.cascadeId);
      }
    }
    if (!missing.length) return;
    const first = nativeIds[0];
    const last = nativeIds[nativeIds.length - 1];
    for (const candidate of [owner, owner.alternate]) {
      if (!candidate) continue;
      for (let h = candidate.memoizedState; h; h = h.next) {
        const s = h.memoizedState;
        if (s && typeof s === 'object' && Object.keys(s).length === 1 && Array.isArray(s.current)) {
          const arr = s.current;
          if (arr.length >= nativeIds.length && arr[0] === first && arr[nativeIds.length - 1] === last) {
            const existing = new Set(arr);
            const toAdd = missing.filter(id => !existing.has(id));
            if (toAdd.length) {
              s.current = [...arr, ...toAdd];
            }
          }
        }
      }
    }
  }

  // ---- Preferences Store ----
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
      if (Object.keys(changes).some(name => name.startsWith(prefix) || name === 'projectsArchivedOnlyView')) {
        notify();
      }
    });
    const getRaw = suffix => storage.get(prefix + suffix);
    const prefs = {
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      snapshot: () => revision,
      isManual(scope) {
        return enabled && model.readScopeMode(getRaw, scope) === 'manual';
      },
      isGroupManual(groupId) {
        const scope = model.resolveScope(groupId);
        return scope ? prefs.isManual(scope) : false;
      },
      setMode(scope, value) {
        if (!enabled || (scope !== 'standalone' && scope !== 'projects')) return;
        if (value !== 'manual' && value !== 'recent') return;
        const current = prefs.isManual(scope) ? 'manual' : 'recent';
        if (value === current && storage.get(modeKey(scope)) === value) return;
        const before = revision;
        storage.store(modeKey(scope), value);
        if (revision === before) notify();
      },
      toggleScope(scope) {
        const next = prefs.isManual(scope) ? 'recent' : 'manual';
        prefs.setMode(scope, next);
        return next;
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
        if (!prefs.isGroupManual(id) || ids === prefs.order(id)) return;
        const before = revision;
        storage.store(groupKey(id), JSON.stringify(ids));
        if (revision === before) notify();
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

  // ---- Toggle Button UI ----
  function tooltipText(scope, manual) {
    const label = scope === 'standalone' ? 'Conversations' : 'Projects 会话';
    return manual
      ? `${label}：手动排序 · 点击切回最近更新`
      : `${label}：最近更新 · 点击开启手动排序`;
  }

  function OrderToggleButton({ scope, manual, onToggle }) {
    const text = tooltipText(scope, manual);
    return origCreateElement(
      'button',
      {
        type: 'button',
        className: 'ag-convo-order-toggle',
        'data-testid': `ag-convo-order-toggle-${scope}`,
        'data-manual': manual ? 'true' : 'false',
        'aria-label': text,
        'aria-pressed': manual,
        onPointerDown: e => { e.stopPropagation(); },
        onMouseEnter: e => { tooltip.show(e.currentTarget, tooltipText(scope, manual), false); },
        onMouseLeave: e => { tooltip.hide(e.currentTarget); },
        onFocus: e => { tooltip.show(e.currentTarget, tooltipText(scope, manual), false); },
        onBlur: e => { tooltip.hide(e.currentTarget); },
        onClick: e => {
          e.stopPropagation();
          e.preventDefault();
          const nextMode = onToggle(scope);
          tooltip.show(e.currentTarget, tooltipText(scope, nextMode === 'manual'), true);
        },
      },
      origCreateElement(
        'svg',
        { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        origCreateElement('path', { d: 'M5.25 3.25v9.5M5.25 3.25 3 5.5M5.25 3.25 7.5 5.5M10.75 12.75v-9.5M10.75 12.75 8.5 10.5M10.75 12.75 13 10.5' })
      )
    );
  }

  // ---- DOM Geometry Helpers for Drag Reorder ----
  function parseTranslateY(transform) {
    if (!transform) return null;
    const match = String(transform).match(/translateY\(([-\d.]+)px\)/);
    return match ? Number(match[1]) : null;
  }

  function measureDragTarget(dragState, clientX, clientY, hoveredDropSectionId) {
    const sidebarEl = host.document.querySelector('[role="navigation"][aria-label="Sidebar"]');
    const listEl = host.document.querySelector('[data-testid="conversation-list-sidebar"]');
    const innerEl = listEl?.firstElementChild;
    if (!sidebarEl || !listEl || !innerEl) return null;

    const sidebarRect = sidebarEl.getBoundingClientRect();
    if (clientX < sidebarRect.left || clientX > sidebarRect.right) return null;

    const { groupId, startFlatIndex, endFlatIndex, baseVisibleIds } = dragState;
    if (hoveredDropSectionId &&
        hoveredDropSectionId !== groupId &&
        hoveredDropSectionId !== `header-${groupId}` &&
        hoveredDropSectionId !== `section-${groupId}`) {
      return null;
    }

    const innerRect = innerEl.getBoundingClientRect();
    const relY = clientY - innerRect.top;
    const mountedSlots = [];
    let headerEl = null;
    let afterEl = null;

    for (const child of innerEl.children) {
      const idxAttr = child.getAttribute('data-index');
      if (idxAttr == null) continue;
      const idx = Number(idxAttr);
      if (idx === startFlatIndex - 1) {
        headerEl = child;
        continue;
      }
      if (idx === endFlatIndex + 1) {
        afterEl = child;
        continue;
      }
      if (idx < startFlatIndex || idx > endFlatIndex) continue;
      let top = parseTranslateY(child.style.transform);
      if (top == null) top = child.getBoundingClientRect().top - innerRect.top;
      const height = child.offsetHeight || child.getBoundingClientRect().height || 34;
      mountedSlots.push({ index: idx - startFlatIndex, top, height });
    }

    if (!mountedSlots.length) return null;
    mountedSlots.sort((a, b) => a.index - b.index);

    const firstSlot = mountedSlots[0];
    const lastSlot = mountedSlots[mountedSlots.length - 1];

    let minY = -Infinity;
    if (firstSlot.index === 0) {
      if (headerEl && headerEl.style.position !== 'sticky') {
        const hTop = parseTranslateY(headerEl.style.transform);
        const headerTop = hTop != null ? hTop : (headerEl.getBoundingClientRect().top - innerRect.top);
        minY = Math.min(headerTop, firstSlot.top - 12);
      } else {
        minY = firstSlot.top - 12;
      }
    } else if (clientY < sidebarRect.top) {
      return null;
    }

    let maxY = Infinity;
    if (groupId !== 'standalone' && lastSlot.index === baseVisibleIds.length - 1) {
      const hasShowMore = afterEl && !afterEl.getAttribute('data-sidebar-section-drop-id') &&
        /show\s+\d+\s+more|show\s+less/i.test(afterEl.textContent || '');
      maxY = lastSlot.top + lastSlot.height + (hasShowMore ? (afterEl.offsetHeight || 32) : 6);
    } else if (groupId === 'standalone' && clientY > sidebarRect.bottom + 12) {
      return null;
    }

    if (relY < minY || relY > maxY) return null;
    return model.computeDropSlot(mountedSlots, relY);
  }

  // ---- Wrapped Virtual List Component ----
  function createWrappedList(OrigList) {
    function ConvoOrderList(props) {
      const storage = findStorageService();
      const prefs = React.useMemo(() => (storage ? preferences(storage) : null), [storage]);
      const subscribe = React.useCallback(cb => (prefs ? prefs.subscribe(cb) : () => {}), [prefs]);
      const getSnapshot = React.useCallback(() => (prefs ? prefs.snapshot() : 0), [prefs]);
      const revision = React.useSyncExternalStore(subscribe, getSnapshot);

      const [dragPreview, setDragPreview] = React.useState(null);
      const [ownerTick, setOwnerTick] = React.useState(0);
      const dragRef = React.useRef(null);
      const latestProjectedRef = React.useRef(null);
      const latestFullGroupsRef = React.useRef(null);
      const latestPaginatedGroupsRef = React.useRef(new Set());
      const latestHoveredRef = React.useRef(props.hoveredDropSectionId);
      latestHoveredRef.current = props.hoveredDropSectionId;

      React.useEffect(() => {
        ensureStyle();
        mounted++;
        return () => {
          mounted--;
          tooltip.hide();
        };
      }, []);

      const groupBy = props.subtitleContext?.groupBy ?? meta.groupBy ?? 'project';
      meta.groupBy = groupBy;
      const mainHeader = props.items.find(it => it.type === 'section-header' && (it.id === 'main-section-header' || it.sectionId === 'main-section-header'));
      const archivedByStorage = storage?.get?.('projectsArchivedOnlyView') === 'true';
      const archivedByTitle = typeof mainHeader?.title === 'string' && mainHeader.title.includes('(Archived)');
      const archivedOnly = archivedByStorage || archivedByTitle || meta.archivedOnly;
      const isProjectGrouping = (groupBy === 'project' || groupBy === 'repo') && !archivedOnly && !meta.inboxMode;

      const standaloneManual = Boolean(prefs && isProjectGrouping && prefs.isManual('standalone'));
      const projectsManual = Boolean(prefs && isProjectGrouping && prefs.isManual('projects'));

      const paginatedGroups = React.useMemo(() => {
        const set = new Set();
        for (const row of props.items) {
          if (row.type === 'show-more' && row.groupId) set.add(row.groupId);
        }
        return set;
      }, [props.items]);
      latestPaginatedGroupsRef.current = paginatedGroups;

      const groupState = React.useMemo(() => {
        if (!enabled || !isProjectGrouping) return { groups: [], complete: false, fromOwner: false };
        return resolveFullGroups(props.items);
      }, [props.items, isProjectGrouping, revision, ownerTick]);
      const fullGroups = groupState.groups;
      latestFullGroupsRef.current = groupState;
      meta.managedGroupCount = fullGroups.length;
      meta.ownerFound = groupState.fromOwner;
      meta.ownerComplete = groupState.complete;

      // On first mount, listDom is not attached during render; resolve the host owner
      // synchronously before paint so manual ordering immediately uses full groups.
      React.useLayoutEffect(() => {
        if (!enabled || !isProjectGrouping || groupState.fromOwner) return;
        if (resolveOwnerSnapshot(props.items)) {
          setOwnerTick(n => n + 1);
        }
      }, [props.items, isProjectGrouping, groupState.fromOwner]);

      // Project manual ordering onto flatItems before applying live drag preview.
      const projectedItems = React.useMemo(() => {
        if (!enabled || !prefs || !isProjectGrouping || (!standaloneManual && !projectsManual)) {
          return props.items;
        }
        const projected = model.projectRows(
          { groups: fullGroups, flatItems: props.items },
          id => prefs.order(id),
          id => prefs.isGroupManual(id)
        );
        return projected.flatItems;
      }, [props.items, fullGroups, prefs, isProjectGrouping, standaloneManual, projectsManual, revision]);
      latestProjectedRef.current = projectedItems;

      // Ensure native drag accepts promoted conversations pulled up from below Show More.
      React.useLayoutEffect(() => {
        if (!enabled || !isProjectGrouping || projectedItems === props.items) return;
        syncNativeDragRowIds(props.items, projectedItems);
      }, [props.items, projectedItems, isProjectGrouping]);

      // Persist newly discovered conversations at the top of enabled manual groups.
      // Skip paginated groups while falling back so truncated slices never scramble initial order.
      React.useEffect(() => {
        if (!enabled || !prefs || !isProjectGrouping) return;
        for (const group of fullGroups) {
          if (!prefs.isGroupManual(group.id)) continue;
          if (!groupState.fromOwner && paginatedGroups.has(group.id)) continue;
          const saved = prefs.order(group.id);
          const ids = group.items.map(it => it.cascadeId);
          prefs.write(group.id, model.includeNew(saved, ids));
        }
      }, [prefs, revision, fullGroups, groupState.fromOwner, paginatedGroups, isProjectGrouping, standaloneManual, projectsManual]);

      // Track active native drag when dragging a row inside a manual group.
      const draggedRowId = props.draggedRowId ?? null;
      React.useEffect(() => {
        if (!enabled || !prefs || !isProjectGrouping || !draggedRowId) {
          dragRef.current = null;
          setDragPreview(null);
          return;
        }

        const items = latestProjectedRef.current || [];
        let sourceGroupId = null;
        for (const it of items) {
          if (it.type === 'row' && !it.folderId && it.cascadeId === draggedRowId) {
            sourceGroupId = it.groupId;
            break;
          }
        }
        if (!sourceGroupId || !prefs.isGroupManual(sourceGroupId)) {
          dragRef.current = null;
          setDragPreview(null);
          return;
        }

        let startFlatIndex = -1;
        let endFlatIndex = -1;
        const baseVisibleIds = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.type === 'row' && !it.folderId && it.groupId === sourceGroupId) {
            if (startFlatIndex === -1) startFlatIndex = i;
            endFlatIndex = i;
            baseVisibleIds.push(it.cascadeId);
          }
        }
        const sourceSlotIndex = baseVisibleIds.indexOf(draggedRowId);
        if (sourceSlotIndex < 0 || baseVisibleIds.length < 2) {
          dragRef.current = null;
          setDragPreview(null);
          return;
        }

        const fullGroup = (latestFullGroupsRef.current?.groups || []).find(g => g.id === sourceGroupId);
        const fullGroupIds = fullGroup ? fullGroup.items.map(it => it.cascadeId) : baseVisibleIds.slice();

        const state = {
          groupId: sourceGroupId,
          draggedId: draggedRowId,
          startFlatIndex,
          endFlatIndex,
          baseVisibleIds,
          fullGroupIds,
          sourceSlotIndex,
          targetSlotIndex: sourceSlotIndex,
          cancelled: false,
        };
        dragRef.current = state;

        let rafId = 0;
        const updateFromCoords = (x, y) => {
          const cur = dragRef.current;
          if (!cur || cur.cancelled) return;
          const slot = measureDragTarget(cur, x, y, latestHoveredRef.current);
          if (slot === cur.targetSlotIndex) return;
          cur.targetSlotIndex = slot;
          if (slot == null || slot === cur.sourceSlotIndex) {
            setDragPreview(null);
          } else {
            setDragPreview({ groupId: cur.groupId, draggedId: cur.draggedId, targetSlotIndex: slot });
          }
        };

        const scheduleUpdate = (x, y) => {
          lastPointer.x = x;
          lastPointer.y = y;
          lastPointer.valid = true;
          if (rafId) return;
          rafId = host.requestAnimationFrame(() => {
            rafId = 0;
            updateFromCoords(lastPointer.x, lastPointer.y);
          });
        };

        const onPointerMove = e => scheduleUpdate(e.clientX, e.clientY);
        const onScroll = () => {
          if (lastPointer.valid) scheduleUpdate(lastPointer.x, lastPointer.y);
        };
        const onKeyDown = e => {
          if (e.key === 'Escape' && dragRef.current) {
            dragRef.current.cancelled = true;
            dragRef.current.targetSlotIndex = null;
            setDragPreview(null);
          }
        };
        const onPointerCancel = () => {
          if (dragRef.current) {
            dragRef.current.cancelled = true;
            dragRef.current.targetSlotIndex = null;
          }
          setDragPreview(null);
        };
        const onPointerUp = e => {
          const cur = dragRef.current;
          if (!cur || cur.cancelled) return;
          const finalSlot = measureDragTarget(cur, e.clientX, e.clientY, latestHoveredRef.current);
          dragRef.current = null;
          setDragPreview(null);
          if (finalSlot == null || finalSlot === cur.sourceSlotIndex) return;
          const droppedIds = cur.baseVisibleIds.filter(id => id !== cur.draggedId);
          droppedIds.splice(finalSlot, 0, cur.draggedId);
          const saved = prefs.order(cur.groupId);
          const next = model.move(saved, cur.fullGroupIds, droppedIds, cur.draggedId);
          prefs.write(cur.groupId, next);
        };

        host.addEventListener('pointermove', onPointerMove, true);
        host.addEventListener('pointerup', onPointerUp, true);
        host.addEventListener('pointercancel', onPointerCancel, true);
        host.addEventListener('keydown', onKeyDown, true);
        host.document.addEventListener('scroll', onScroll, true);

        if (lastPointer.valid) updateFromCoords(lastPointer.x, lastPointer.y);

        return () => {
          if (rafId) host.cancelAnimationFrame(rafId);
          host.removeEventListener('pointermove', onPointerMove, true);
          host.removeEventListener('pointerup', onPointerUp, true);
          host.removeEventListener('pointercancel', onPointerCancel, true);
          host.removeEventListener('keydown', onKeyDown, true);
          host.document.removeEventListener('scroll', onScroll, true);
        };
      }, [draggedRowId, prefs, isProjectGrouping]);

      const onToggleScope = React.useCallback(scope => {
        if (!prefs) return 'recent';
        const nextMode = prefs.toggleScope(scope);
        if (nextMode === 'manual') {
          const state = latestFullGroupsRef.current;
          const groups = state?.groups || [];
          const fromOwner = Boolean(state?.fromOwner);
          const paginated = latestPaginatedGroupsRef.current || new Set();
          for (const group of groups) {
            if (model.resolveScope(group.id) !== scope) continue;
            if (!fromOwner && paginated.has(group.id)) continue;
            const saved = prefs.order(group.id);
            const ids = group.items.map(it => it.cascadeId);
            prefs.write(group.id, model.includeNew(saved, ids));
          }
        }
        return nextMode;
      }, [prefs]);

      // Apply live drag preview + inject section header toggle buttons cleanly.
      const finalItems = React.useMemo(() => {
        let items = projectedItems;
        if (dragPreview && draggedRowId === dragPreview.draggedId) {
          items = model.previewDragItems(items, dragPreview.groupId, dragPreview.draggedId, dragPreview.targetSlotIndex);
        }
        if (!enabled || !prefs || !isProjectGrouping) return items;

        let changed = false;
        const decorated = items.map(item => {
          if (item.type !== 'section-header') return item;
          const isStandalone = item.id === 'section-standalone' || item.sectionId === 'standalone' || item.collapseId === 'standalone';
          const isProjects = item.id === 'main-section-header' || item.sectionId === 'main-section-header' || item.collapseId === 'main-section-header';
          if (!isStandalone && !isProjects) return item;
          const scope = isStandalone ? 'standalone' : 'projects';
          const manual = scope === 'standalone' ? standaloneManual : projectsManual;
          const btn = origCreateElement(OrderToggleButton, {
            key: `ag-convo-order-toggle-${scope}`,
            scope,
            manual,
            onToggle: onToggleScope,
          });
          changed = true;
          return {
            ...item,
            headerActions: origCreateElement(React.Fragment, null, btn, item.headerActions),
          };
        });
        return changed ? decorated : items;
      }, [projectedItems, dragPreview, draggedRowId, prefs, isProjectGrouping, standaloneManual, projectsManual, onToggleScope]);

      if (!enabled) return origCreateElement(OrigList, props);
      return origCreateElement(OrigList, finalItems === props.items ? props : { ...props, items: finalItems });
    }

    ConvoOrderList.displayName = WRAPPER_DISPLAY_NAME;
    ConvoOrderList.__agConvoOrderWrapper = true;
    return ConvoOrderList;
  }

  // ---- Intercept React.createElement via Semantic Props ----
  function isSidebarVirtualListProps(props) {
    return Boolean(
      props &&
      Array.isArray(props.items) &&
      typeof props.onTogglePagination === 'function' &&
      typeof props.customHeaderRenderer === 'function' &&
      typeof props.getItemProps === 'function' &&
      (props.surface ?? 'sidebar') === 'sidebar'
    );
  }

  function isDragOverlayProps(props) {
    return Boolean(
      props &&
      Array.isArray(props.groups) &&
      typeof props.groupBy === 'string' &&
      props.dnd &&
      typeof props.dnd === 'object' &&
      'draggedCascadeId' in props.dnd &&
      (props.surface ?? 'sidebar') === 'sidebar'
    );
  }

  function isCustomizeMenuProps(props) {
    return Boolean(
      props &&
      'groupBy' in props &&
      typeof props.setGroupBy === 'function' &&
      'archivedOnly' in props &&
      typeof props.setArchivedOnly === 'function'
    );
  }

  function patchedCreateElement(type, props) {
    if (enabled && typeof type === 'function' && props) {
      if (isSidebarVirtualListProps(props)) {
        let wrapped = wrappedComponents.get(type);
        if (!wrapped) {
          wrapped = createWrappedList(type);
          wrappedComponents.set(type, wrapped);
        }
        const args = Array.prototype.slice.call(arguments);
        args[0] = wrapped;
        return origCreateElement.apply(this, args);
      }
      if (isDragOverlayProps(props)) {
        meta.groupBy = props.groupBy;
      } else if (isCustomizeMenuProps(props)) {
        meta.groupBy = props.groupBy;
        meta.archivedOnly = Boolean(props.archivedOnly);
        meta.inboxMode = Boolean(props.inboxMode?.enabled);
      }
    }
    return origCreateElement.apply(this, arguments);
  }

  // Repaint the mounted Sidebar container cleanly while preserving scrollTop.
  function refreshMountedSidebar() {
    for (const nav of host.document.querySelectorAll('[role="navigation"][aria-label="Sidebar"]')) {
      const scrollEl = nav.querySelector('[data-sidebar-scroll-container]') || nav.querySelector('.overflow-y-auto');
      const savedScrollTop = scrollEl ? scrollEl.scrollTop : null;
      let owner = getFiber(nav);
      let dispatched = false;
      for (let depth = 0; depth < 12 && owner && !dispatched; depth++, owner = owner.return) {
        if (typeof owner.type !== 'function') continue;
        for (let hook = owner.memoizedState; hook; hook = hook.next) {
          const state = hook.memoizedState;
          if (state && typeof state === 'object' &&
              typeof state.top === 'boolean' && typeof state.bottom === 'boolean' &&
              Object.keys(state).length === 2 && typeof hook.queue?.dispatch === 'function') {
            hook.queue.dispatch(previous => ({ ...previous }));
            dispatched = true;
            break;
          }
        }
      }
      if (savedScrollTop != null && scrollEl) {
        host.requestAnimationFrame(() => {
          if (scrollEl.isConnected && Math.abs(scrollEl.scrollTop - savedScrollTop) > 1) {
            scrollEl.scrollTop = savedScrollTop;
          }
        });
      }
    }
  }

  ensureStyle();
  React.createElement = patchedCreateElement;

  host[key] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      const storage = findStorageService();
      const prefs = storage ? preferences(storage) : null;
      return {
        version: VERSION,
        build: BUILD,
        appVersion: config?.appVersion || '',
        mounted,
        active: enabled,
        groupBy: meta.groupBy,
        archivedOnly: meta.archivedOnly,
        managedGroupCount: meta.managedGroupCount,
        ownerFound: meta.ownerFound,
        ownerComplete: meta.ownerComplete,
        modes: prefs
          ? {
              standalone: prefs.isManual('standalone') ? 'manual' : 'recent',
              projects: prefs.isManual('projects') ? 'manual' : 'recent',
            }
          : null,
      };
    },
    remove() {
      enabled = false;
      if (React.createElement === patchedCreateElement) {
        React.createElement = origCreateElement;
      }
      host.removeEventListener('pointerdown', onGlobalPointerTrack, true);
      host.removeEventListener('pointermove', onGlobalPointerTrack, true);
      tooltip.destroy();
      styleEl.remove();
      for (const prefs of stores.values()) prefs.stop();
      stores.clear();
      cachedOwnerFiber = null;
      delete host[key];
      refreshMountedSidebar();
    },
  };

  refreshMountedSidebar();
}
