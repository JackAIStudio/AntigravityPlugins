(() => {
  const GLOBAL_KEY = '__antigravityNotifDedupV1';
  const BINDING = '__antigravityNotifDedupRequestV1';
  const LOCK_NAME = '__antigravity_notif_dedup_lock_v1__';
  const STORAGE_PREFIX = '__agy_notif_dedup_v1__:';

  if (window[GLOBAL_KEY]?.active) return;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const CASCADE_PATH_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;
  const AGENT_FINISHED_ID_RE = /^agent-finished-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-\d+)?$/i;
  const TRAILING_UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

  const windowId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const outbox = new Map();
  const pending = new Map();
  const patchedServices = new Map();
  let NativeWebNotification = typeof window.Notification === 'function' ? window.Notification : null;
  let webNotificationPatched = false;
  let lastEventCascadeId = '';
  let lastEventCascadeAt = 0;
  let lastStateSignature = '';
  let disposed = false;

  const localStats = {
    hookedServices: 0,
    allowedNotifications: 0,
    suppressedNotifications: 0,
    allowedSounds: 0,
    suppressedSounds: 0,
    fallbackDecisions: 0,
  };

  function makeRequestId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
      const r = (Math.random() * 16) | 0;
      const v = ch === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function extractActiveCascadeId() {
    for (const part of [location.pathname, location.hash, location.search]) {
      if (typeof part !== 'string' || !part) continue;
      const m = part.match(CASCADE_PATH_RE);
      if (m) return m[1].toLowerCase();
    }
    return '';
  }

  function extractCascadeIdFromOptions(options) {
    if (!options || typeof options !== 'object') return '';
    const raw = options.payload?.cascadeId || options.cascadeId;
    if (typeof raw === 'string' && UUID_RE.test(raw.trim())) {
      return raw.trim().toLowerCase();
    }
    if (typeof options.id === 'string') {
      const m1 = options.id.trim().match(AGENT_FINISHED_ID_RE);
      if (m1) return m1[1].toLowerCase();
      const m2 = options.id.trim().match(TRAILING_UUID_RE);
      if (m2) return m2[1].toLowerCase();
    }
    return '';
  }

  function getWindowState() {
    return {
      windowId,
      visible: document.visibilityState === 'visible',
      focused: document.visibilityState === 'visible' && document.hasFocus(),
      cascadeId: extractActiveCascadeId(),
      pathname: location.pathname,
      ts: Date.now(),
    };
  }

  function syncLocalWindowPresence(state = getWindowState()) {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}windows`);
      const map = raw ? JSON.parse(raw) : {};
      const now = Date.now();
      for (const k of Object.keys(map)) {
        if (!map[k] || now - (map[k].ts || 0) > 15_000) delete map[k];
      }
      if (disposed) {
        delete map[windowId];
      } else {
        map[windowId] = state;
      }
      localStorage.setItem(`${STORAGE_PREFIX}windows`, JSON.stringify(map));
    } catch {}
  }

  function callDaemon(payload, timeoutMs = 450) {
    const binding = window[BINDING];
    if (typeof binding !== 'function') return Promise.resolve(null);
    const requestId = makeRequestId();
    outbox.set(requestId, { requestId, ...payload });
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        outbox.delete(requestId);
        pending.delete(requestId);
        resolve(null);
      }, timeoutMs);
      pending.set(requestId, {
        resolve: value => {
          clearTimeout(timer);
          pending.delete(requestId);
          resolve(value);
        },
      });
      try {
        binding(requestId);
      } catch {
        clearTimeout(timer);
        outbox.delete(requestId);
        pending.delete(requestId);
        resolve(null);
      }
    });
  }

  function reportState(force = false) {
    if (disposed) return;
    const state = getWindowState();
    syncLocalWindowPresence(state);
    const sig = `${state.visible ? 1 : 0}:${state.focused ? 1 : 0}:${state.cascadeId}`;
    if (!force && sig === lastStateSignature) return;
    lastStateSignature = sig;
    void callDaemon({ action: 'reportState', state }, 300);
  }

  async function fallbackWithLock(fn) {
    if (navigator.locks?.request) {
      return navigator.locks.request(LOCK_NAME, fn);
    }
    return fn();
  }

  async function fallbackAcquireNotification(options) {
    localStats.fallbackDecisions += 1;
    try {
      return await fallbackWithLock(() => {
        const now = Date.now();
        const cascadeId = extractCascadeIdFromOptions(options);
        syncLocalWindowPresence();
        if (cascadeId) {
          try {
            const winMap = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}windows`) || '{}');
            for (const w of Object.values(winMap)) {
              if (w && now - (w.ts || 0) < 12_000 && w.visible && w.focused && w.cascadeId === cascadeId) {
                return { allow: false, reason: 'focused_in_window_fallback' };
              }
            }
          } catch {}
        }
        const id = typeof options?.id === 'string' ? options.id.trim() : '';
        const title = typeof options?.title === 'string' ? options.title.trim() : '';
        const body = typeof options?.body === 'string' ? options.body.trim() : '';
        const keys = [];
        if (id) keys.push({ k: `id:${id}`, ttl: 120_000 });
        if (cascadeId && (AGENT_FINISHED_ID_RE.test(id) || /^Agent finished(?::|$)/i.test(body))) {
          keys.push({ k: `fin:${cascadeId}`, ttl: 4_500 });
        }
        keys.push({ k: `cnt:${cascadeId}:${title}\u0000${body}`, ttl: 4_500 });

        const seen = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}seen`) || '{}');
        for (const k of Object.keys(seen)) {
          if (now >= seen[k]) delete seen[k];
        }
        for (const { k } of keys) {
          if (seen[k] && now < seen[k]) {
            localStorage.setItem(`${STORAGE_PREFIX}seen`, JSON.stringify(seen));
            return { allow: false, reason: 'duplicate_fallback' };
          }
        }
        for (const { k, ttl } of keys) {
          seen[k] = now + ttl;
        }
        localStorage.setItem(`${STORAGE_PREFIX}seen`, JSON.stringify(seen));
        return { allow: true, reason: 'winner_fallback' };
      });
    } catch {
      return { allow: true, reason: 'fail_open' };
    }
  }

  async function fallbackAcquireSound(soundFile, cascadeId) {
    try {
      return await fallbackWithLock(() => {
        const now = Date.now();
        if (cascadeId) {
          try {
            const winMap = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}windows`) || '{}');
            for (const w of Object.values(winMap)) {
              if (w && now - (w.ts || 0) < 12_000 && w.visible && w.focused && w.cascadeId === cascadeId) {
                return { allow: false, reason: 'focused_in_window_fallback' };
              }
            }
          } catch {}
        }
        const key = `snd:${soundFile || 'default'}`;
        const seen = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}seen`) || '{}');
        if (seen[key] && now < seen[key]) {
          return { allow: false, reason: 'duplicate_fallback' };
        }
        seen[key] = now + 2_500;
        localStorage.setItem(`${STORAGE_PREFIX}seen`, JSON.stringify(seen));
        return { allow: true, reason: 'winner_fallback' };
      });
    } catch {
      return { allow: true, reason: 'fail_open' };
    }
  }

  async function decideNotification(options) {
    const cleanOptions = {
      id: typeof options?.id === 'string' ? options.id.slice(0, 220) : '',
      title: typeof options?.title === 'string' ? options.title.slice(0, 180) : '',
      body: typeof options?.body === 'string' ? options.body.slice(0, 260) : '',
      payload: options?.payload?.cascadeId ? { cascadeId: String(options.payload.cascadeId).slice(0, 64) } : undefined,
    };
    const res = await callDaemon({
      action: 'acquireNotification',
      state: getWindowState(),
      options: cleanOptions,
    }, 450);
    if (res && typeof res.allow === 'boolean') return res;
    return fallbackAcquireNotification(cleanOptions);
  }

  async function decideSound(soundFile, cascadeId) {
    const cleanSound = typeof soundFile === 'string' ? soundFile.slice(0, 220) : '';
    const res = await callDaemon({
      action: 'acquireSound',
      state: getWindowState(),
      soundFile: cleanSound,
      cascadeId: cascadeId || '',
    }, 450);
    if (res && typeof res.allow === 'boolean') return res;
    return fallbackAcquireSound(cleanSound, cascadeId);
  }

  function patchNotificationService(service) {
    if (!service || typeof service !== 'object' || patchedServices.has(service)) return false;
    if (typeof service.sendNotification !== 'function') return false;

    const origSend = service.sendNotification;
    const origPlaySound = typeof service.playSound === 'function' ? service.playSound : null;

    service.sendNotification = async function patchedSendNotification(options) {
      if (disposed) return origSend.call(this, options);
      const cascadeId = extractCascadeIdFromOptions(options);
      if (cascadeId) {
        lastEventCascadeId = cascadeId;
        lastEventCascadeAt = Date.now();
      }
      const enabled = this?.stateStore?.getEnableNotificationsForSpecialEvents?.() ?? true;
      if (!enabled) {
        return origSend.call(this, options);
      }
      const decision = await decideNotification(options);
      if (decision?.allow === false) {
        localStats.suppressedNotifications += 1;
        return undefined;
      }
      localStats.allowedNotifications += 1;
      return origSend.call(this, options);
    };

    if (origPlaySound) {
      service.playSound = async function patchedPlaySound(soundOpts) {
        if (disposed) return origPlaySound.call(this, soundOpts);
        const soundsEnabled = this?.stateStore?.getEnableSoundsForSpecialEvents?.() ?? false;
        if (!soundsEnabled) {
          return origPlaySound.call(this, soundOpts);
        }
        // 等待同一调用栈紧随其后的 sendNotification 记录本轮事件的 cascadeId
        await new Promise(resolve => setTimeout(resolve, 25));
        if (disposed) return origPlaySound.call(this, soundOpts);
        const cascadeId = (Date.now() - lastEventCascadeAt < 400) ? lastEventCascadeId : '';
        const decision = await decideSound(soundOpts?.soundFile, cascadeId);
        if (decision?.allow === false) {
          localStats.suppressedSounds += 1;
          return undefined;
        }
        localStats.allowedSounds += 1;
        return origPlaySound.call(this, soundOpts);
      };
    }

    patchedServices.set(service, { origSend, origPlaySound });
    localStats.hookedServices = patchedServices.size;
    return true;
  }

  function findAndPatchServices() {
    if (disposed) return 0;
    const rootEl = document.querySelector('#root') || document.body?.firstElementChild;
    if (!rootEl) return patchedServices.size;
    const fiberKey = Object.keys(rootEl).find(k => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
    if (!fiberKey || !rootEl[fiberKey]) return patchedServices.size;

    const queue = [rootEl[fiberKey]];
    const visitedFibers = new WeakSet();
    const seenObjects = new WeakSet();
    let count = 0;

    function scanObject(obj, depth = 0) {
      if (!obj || typeof obj !== 'object' || seenObjects.has(obj) || depth > 7) return;
      seenObjects.add(obj);
      if (typeof obj.sendNotification === 'function' && ('bridge' in obj || typeof obj.playSound === 'function')) {
        patchNotificationService(obj);
        return;
      }
      let keys;
      try {
        keys = Object.keys(obj);
      } catch {
        return;
      }
      if (keys.length > 80) return;
      for (const k of keys) {
        if (k === 'children' || k === 'stateNode' || k === 'return' || k === 'alternate' || k === '_owner') continue;
        try {
          scanObject(obj[k], depth + 1);
        } catch {}
      }
    }

    while (queue.length && count < 120) {
      const fiber = queue.shift();
      if (!fiber || visitedFibers.has(fiber)) continue;
      visitedFibers.add(fiber);
      count += 1;
      scanObject(fiber.memoizedProps, 0);
      scanObject(fiber.memoizedState, 0);
      if (patchedServices.size > 0 && count >= 12) break;
      if (fiber.child) queue.push(fiber.child);
      if (fiber.sibling) queue.push(fiber.sibling);
    }
    return patchedServices.size;
  }

  // 兜底拦截 Web Notification 构造器（防止无 nativeNotifications 桥接时回退到 Web Notification 重复弹窗）
  function patchWebNotification() {
    if (!NativeWebNotification || webNotificationPatched) return;
    const desc = Object.getOwnPropertyDescriptor(window, 'Notification');
    if (desc && desc.configurable === false && desc.writable === false) return;

    function WrappedNotification(title, options = {}) {
      const synthetic = {
        id: options?.tag || '',
        title: String(title ?? ''),
        body: typeof options?.body === 'string' ? options.body : '',
        payload: options?.data?.cascadeId ? { cascadeId: options.data.cascadeId } : undefined,
      };
      const target = new EventTarget();
      decideNotification(synthetic).then(decision => {
        if (decision?.allow === false || disposed) {
          localStats.suppressedNotifications += 1;
          return;
        }
        localStats.allowedNotifications += 1;
        try {
          const real = new NativeWebNotification(title, options);
          real.onclick = ev => {
            target.dispatchEvent(new Event('click'));
            if (typeof target.onclick === 'function') target.onclick(ev);
          };
          real.onclose = ev => {
            target.dispatchEvent(new Event('close'));
            if (typeof target.onclose === 'function') target.onclose(ev);
          };
          real.onerror = ev => {
            target.dispatchEvent(new Event('error'));
            if (typeof target.onerror === 'function') target.onerror(ev);
          };
          target.__real = real;
        } catch {}
      });
      target.close = () => {
        try { target.__real?.close(); } catch {}
      };
      return target;
    }

    Object.defineProperty(WrappedNotification, 'permission', {
      get: () => NativeWebNotification.permission,
    });
    WrappedNotification.requestPermission = (...args) => NativeWebNotification.requestPermission(...args);
    try {
      window.Notification = WrappedNotification;
      webNotificationPatched = true;
    } catch {}
  }

  const onStateEvent = () => reportState(false);
  window.addEventListener('focus', onStateEvent, true);
  window.addEventListener('blur', onStateEvent, true);
  window.addEventListener('popstate', onStateEvent, true);
  window.addEventListener('hashchange', onStateEvent, true);
  document.addEventListener('visibilitychange', onStateEvent, true);

  patchWebNotification();
  findAndPatchServices();
  reportState(true);

  const pollTimer = setInterval(() => {
    findAndPatchServices();
    reportState(false);
    syncLocalWindowPresence();
  }, 1500);

  window[GLOBAL_KEY] = {
    active: true,
    windowId,
    inspect() {
      findAndPatchServices();
      return {
        active: !disposed,
        windowId,
        hookedServices: patchedServices.size,
        webNotificationPatched,
        state: getWindowState(),
        stats: { ...localStats },
      };
    },
    getState() {
      return getWindowState();
    },
    takeRequest(requestId) {
      const req = outbox.get(requestId) || null;
      outbox.delete(requestId);
      return req;
    },
    complete(requestId, result) {
      const entry = pending.get(requestId);
      if (entry) entry.resolve(result);
    },
    remove() {
      if (disposed) return;
      disposed = true;
      clearInterval(pollTimer);
      window.removeEventListener('focus', onStateEvent, true);
      window.removeEventListener('blur', onStateEvent, true);
      window.removeEventListener('popstate', onStateEvent, true);
      window.removeEventListener('hashchange', onStateEvent, true);
      document.removeEventListener('visibilitychange', onStateEvent, true);
      for (const [service, { origSend, origPlaySound }] of patchedServices) {
        try {
          service.sendNotification = origSend;
          if (origPlaySound) service.playSound = origPlaySound;
        } catch {}
      }
      patchedServices.clear();
      if (webNotificationPatched && NativeWebNotification) {
        try { window.Notification = NativeWebNotification; } catch {}
      }
      for (const entry of pending.values()) {
        try { entry.resolve(null); } catch {}
      }
      pending.clear();
      outbox.clear();
      syncLocalWindowPresence();
      delete window[GLOBAL_KEY];
    },
  };
})();
