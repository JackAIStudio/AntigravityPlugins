(() => {
  const KEY = '__antigravityContextMeterV1';
  const VERSION = '1.7.1';
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();
  let host, shadow, bar, button, popover, taskButton, tasksPopover;
  let currentId = '', payload = null, open = false, tasksOpen = false;
  let renderedSignature = '', renderedTasksSignature = '';
  let detailsBody, quotaToggle, preferenceStatus, tasksBody, tasksSummary;
  let showClaudeGptQuota = true, quotaVisibilityChange = null;
  let expandedTaskId = null, endedCollapsed = false;
  let lastModelMeta = null;
  const payloadCache = new Map();

  function cleanModelLabel(value = '') {
    return String(value ?? '')
      .trim()
      .replace(/^Select model,\s*current:\s*/i, '')
      .replace(/\s*[.,;。；]?\s*Applies to\b.*$/i, '')
      .replace(/\.\s+.*$/, '')
      .trim();
  }

  const fmt = n => n == null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '')}K` : Math.round(n).toLocaleString('en-US');
  const exact = n => n == null ? '—' : Math.round(n).toLocaleString('en-US');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rate = n => Number.isFinite(n) ? `${n.toFixed(1)} tok/s` : '—';
  const seconds = n => Number.isFinite(n) ? `${n.toFixed(2)} 秒` : '—';
  function workDuration(n) {
    if (!Number.isFinite(n)) return '—';
    const elapsed = Math.floor(n);
    const hours = Math.floor(elapsed / 3600), minutes = Math.floor(elapsed / 60) % 60;
    return `${hours ? `${hours}小时` : ''}${hours || minutes ? `${minutes}分` : ''}${elapsed % 60}秒`;
  }
  function liveClock(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '—';
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  function endedDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '—';
    const total = Math.round(sec);
    if (total < 60) return `${total}s`;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return m > 0 ? `${h}h${m}m` : `${h}h`;
    return s > 0 ? `${m}m${s}s` : `${m}m`;
  }
  function clockTime(ms) {
    if (!Number.isFinite(ms)) return '';
    return new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }
  function liveSecondsFor(task, now) {
    if (!task) return null;
    if (task.state === 'running' && Number.isFinite(task.startedAt)) {
      return Math.max(0, (now - task.startedAt) / 1000);
    }
    return task.elapsedSeconds;
  }

  const icons = {
    context: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 14 5 8 8 2 5 8 2ZM2 8l6 3 6-3M2 11l6 3 6-3"/></svg>',
    cache: '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="3.5" rx="5" ry="2"/><path d="M3 3.5v9c0 1.1 2.2 2 5 2s5-.9 5-2v-9M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/></svg>',
    duration: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/></svg>',
    speed: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9 1-6 8h4l-1 6 7-9H9V1Z"/></svg>',
    gemini: '<svg viewBox="0 0 16 16" aria-hidden="true" class="gemini"><path d="M8 0C7.15 5.6 5.6 7.15 0 8c5.6.85 7.15 2.4 8 8 .85-5.6 2.4-7.15 8-8C10.4 7.15 8.85 5.6 8 0Z"/></svg>',
    spin: '<svg viewBox="0 0 16 16" aria-hidden="true" class="task-spin"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.8" fill="none"/><path d="M13.8 8A5.8 5.8 0 0 0 8 2.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
    done: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.3" fill="none"/><path d="M5.4 8.2 7.2 10l3.5-3.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    stopped: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.3" fill="none"/><rect x="5.8" y="5.8" width="4.4" height="4.4" rx="0.8" fill="currentColor" stroke="none"/></svg>',
    error: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.3" fill="none"/><path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>',
  };

  const css = `
    :host{display:block;width:100%;min-width:0;flex:0 0 auto;box-sizing:border-box;color:inherit;font:11px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
    *{box-sizing:border-box}button{font:inherit;color:inherit}
    .bar{width:100%;border-top:1px solid color-mix(in srgb,currentColor 10%,transparent);display:flex;align-items:center;gap:8px;padding:6px 2px 3px;min-width:0}
    .meter{flex:1 1 auto;min-width:0;border:0;background:transparent;display:flex;align-items:center;flex-wrap:nowrap;gap:12px;padding:1px 0;cursor:pointer;text-align:left;opacity:.83;border-radius:0;white-space:nowrap;overflow-x:auto;scrollbar-width:none}.meter::-webkit-scrollbar{display:none}
    .meter:hover,.meter:focus-visible{opacity:1;outline:none}.meter:focus-visible,.task-trigger:focus-visible{box-shadow:0 0 0 2px #729cff66}
    .summary,.quotas{display:inline-flex;width:auto;align-items:center;flex-wrap:nowrap;flex:0 0 auto;gap:12px}.quotas{padding-left:12px;border-left:1px solid color-mix(in srgb,currentColor 14%,transparent)}.quota-group{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.quota-group + .quota-group{padding-left:12px;border-left:1px solid color-mix(in srgb,currentColor 14%,transparent)}.quota-name{font-weight:550;opacity:.85}.quota-low{color:#ba5059}.quota-heading{font-size:11px;font-weight:600;margin:8px 0 3px}.quota-reset{font-size:10px;opacity:.6;margin:-2px 0 6px;line-height:1.5}.quota-details{margin-bottom:12px}.quota-status{opacity:.55;font-weight:400;font-size:10px}.quota-stale{color:#a9752b}
    .group{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}.muted{opacity:.62}.num{font-variant-numeric:tabular-nums;font-weight:550}.num.est{opacity:.72}.icon{display:inline-flex;align-items:center;opacity:.65;flex:0 0 auto}.icon svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}.icon .gemini{fill:#6487d9;stroke:none;width:14px;height:14px}.warn .icon{color:#c78a35;opacity:1}.critical .icon{color:#d05d65;opacity:1}.icon.busy{color:#6e9df4;animation:pulse 1.6s ease-in-out infinite}.icon.stale{color:#c78a35}@keyframes pulse{50%{opacity:.35}}@keyframes spin{to{transform:rotate(360deg)}}
    .task-trigger{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;border:1px solid color-mix(in srgb,currentColor 14%,transparent);background:color-mix(in srgb,currentColor 5%,transparent);cursor:pointer;white-space:nowrap;font-size:11px;line-height:1.35;opacity:.86;transition:opacity .15s,background-color .15s,border-color .15s}
    .task-trigger[hidden]{display:none}
    .task-trigger:hover,.task-trigger[aria-expanded="true"]{opacity:1}
    .task-trigger svg{width:12px;height:12px;flex:0 0 auto}
    .task-trigger.is-running{color:#4f7df3;border-color:color-mix(in srgb,#4f7df3 36%,transparent);background:color-mix(in srgb,#4f7df3 11%,transparent);opacity:1;font-weight:550}
    .task-trigger.is-idle .task-ico{color:#3c9a62}
    .task-spin{animation:spin 1.05s linear infinite}
    .details,.tasks-panel{position:fixed;z-index:2147483600;border:1px solid color-mix(in srgb,currentColor 15%,transparent);background:var(--meter-panel,#202124);color:var(--meter-foreground,#ececec);box-shadow:0 10px 40px #0003;border-radius:12px;padding:15px 16px;font-size:12px;line-height:1.6;max-height:min(560px,80vh);overflow:auto}
    .details{width:min(370px,calc(100vw - 24px))}
    .tasks-panel{width:min(360px,calc(100vw - 24px));padding:13px 14px}
    .details[hidden],.tasks-panel[hidden]{display:none}
    .heading{font-size:13px;font-weight:650;margin-bottom:5px;display:flex;justify-content:space-between;align-items:center;gap:8px}.heading-title{display:inline-flex;align-items:center;gap:6px;min-width:0}.close{border:0;background:transparent;cursor:pointer;font-size:18px;opacity:.6;padding:0 3px;line-height:1}.close:hover{opacity:1}.model{opacity:.6;font-size:11px;overflow-wrap:anywhere;margin-bottom:10px}.row{display:flex;justify-content:space-between;align-items:baseline;gap:15px;margin:5px 0}.row span:first-child{opacity:.65}.row b{font-weight:500;font-variant-numeric:tabular-nums;text-align:right}.section{border-top:1px solid color-mix(in srgb,currentColor 12%,transparent);margin-top:11px;padding-top:8px}.note{font-size:10px;opacity:.6;margin:9px 0 0}.pending{opacity:.65}.chevron{margin-left:auto;opacity:.4}.badge{font-size:10px;opacity:.6}
    .quota-toggle{display:flex;align-items:center;gap:6px;min-height:24px;width:fit-content;max-width:100%;cursor:pointer}.quota-toggle input{margin:0;accent-color:#6487d9}.preference-status{margin:0}
    .tasks-empty{padding:9px 10px;border-radius:8px;border:1px dashed color-mix(in srgb,currentColor 16%,transparent);text-align:center;opacity:.62;font-size:11px;margin-top:6px}
    .tasks-list{display:flex;flex-direction:column;gap:5px;margin-top:8px}
    .tasks-ended{border-top:1px solid color-mix(in srgb,currentColor 11%,transparent);margin-top:10px;padding-top:8px}
    .tasks-ended-toggle{width:100%;border:0;background:transparent;padding:2px 0 4px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-size:11px;opacity:.65;text-align:left}
    .tasks-ended-toggle:hover{opacity:1}
    .task-item{width:100%;border:1px solid transparent;border-radius:8px;padding:6px 8px;background:transparent;cursor:pointer;text-align:left;transition:background-color .12s,border-color .12s}
    .task-item:hover{background:color-mix(in srgb,currentColor 5%,transparent)}
    .task-item.is-running{background:color-mix(in srgb,#4f7df3 7%,transparent);border-color:color-mix(in srgb,#4f7df3 26%,transparent)}
    .task-item.is-running:hover{background:color-mix(in srgb,#4f7df3 11%,transparent)}
    .task-item-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
    .task-item-left{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto}
    .task-ico{display:inline-flex;align-items:center;flex:0 0 auto}.task-ico svg{width:13px;height:13px}
    .task-ico.st-running{color:#4f7df3}.task-ico.st-done{color:#3c9a62}.task-ico.st-error{color:#d05d65}.task-ico.st-stopped{opacity:.58}
    .task-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .task-item.is-running .task-title{font-weight:550}
    .task-item.is-done .task-title,.task-item.is-stopped .task-title{opacity:.78}
    .task-item.is-error .task-title{color:#c9686f}
    .task-tag{flex:0 0 auto;font-size:10px;padding:0 5px;border-radius:4px;border:1px solid color-mix(in srgb,currentColor 16%,transparent);opacity:.72}
    .task-time{flex:0 0 auto;font-variant-numeric:tabular-nums;font-size:11px;opacity:.72}
    .task-item.is-running .task-time{color:#4f7df3;opacity:1;font-weight:550}
    .task-item.is-error .task-time{color:#d05d65;opacity:.92}
    .task-detail{margin-top:6px;padding-top:6px;border-top:1px solid color-mix(in srgb,currentColor 10%,transparent);font-size:11px;display:flex;flex-direction:column;gap:5px}
    .task-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;opacity:.68;flex-wrap:wrap}
    .task-cmd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;line-height:1.45;padding:6px 7px;border-radius:6px;background:color-mix(in srgb,currentColor 6%,transparent);overflow-wrap:anywhere;white-space:pre-wrap;max-height:120px;overflow:auto;user-select:text}
    @media(prefers-reduced-motion:reduce){.icon.busy,.task-spin{animation:none}}
  `;

  function inspect() {
    const cid = location.pathname.match(/\/c\/([0-9a-f-]{36})/i)?.[1] || '';
    const model = document.querySelector('[data-testid="model-selector-trigger"]') || document.querySelector('[aria-label^="Select model, current:"]');
    const label = cleanModelLabel(model?.getAttribute('aria-label')) || cleanModelLabel(model?.textContent);
    const working = Boolean(document.querySelector('[data-testid="input-cancel-button"],.agy-composer-footer button[aria-label^="Stop generation"]'));
    if (cid !== currentId) {
      currentId = cid;
      const quotas = payload?.quotas;
      const updatedAt = payload?.updatedAt;
      const cached = cid ? payloadCache.get(cid) : null;
      if (cached) {
        payload = {
          ...cached,
          cid,
          working,
          selectedModel: label || cached.selectedModel,
          quotas: quotas || cached.quotas,
          updatedAt: updatedAt || Date.now(),
          error: false,
        };
      } else if (cid && lastModelMeta) {
        const sameModel = !label || !lastModelMeta.selectedModel
          || cleanModelLabel(label).toLowerCase() === cleanModelLabel(lastModelMeta.selectedModel).toLowerCase();
        const meta = sameModel ? lastModelMeta : null;
        const coldUsed = meta?.baselineInitialContext ?? null;
        const limit = meta?.limit || 0;
        const speed = meta?.baselineSpeed ?? null;
        const hasEstimate = Boolean(coldUsed != null || limit > 0 || speed != null);
        payload = hasEstimate ? {
          cid,
          working,
          hasData: false,
          hasEstimate: true,
          used: coldUsed,
          exactUsed: null,
          pendingTokens: 0,
          usedEstimated: coldUsed != null,
          contextSource: coldUsed != null ? 'cold-estimate' : 'none',
          baselineInitialContext: coldUsed,
          limit,
          percent: limit > 0 && coldUsed != null ? coldUsed / limit * 100 : null,
          actualInput: null,
          cache: null,
          selectedModel: label || meta.selectedModel,
          model: '',
          speed,
          latestSpeed: null,
          speedEstimated: speed != null,
          speedSource: speed != null ? 'baseline' : 'none',
          speedSampleCount: 0,
          shortSpeedSampleCount: 0,
          baselineSpeedSampleCount: meta.baselineSpeedSampleCount || 0,
          workSeconds: null,
          modelMeta: meta,
          quotas,
          updatedAt: updatedAt || Date.now(),
        } : (quotas ? { quotas, updatedAt } : null);
      } else {
        payload = quotas ? { quotas, updatedAt } : null;
      }
      open = false;
      tasksOpen = false;
      expandedTaskId = null;
      endedCollapsed = false;
      render();
    } else if (payload && payload.cid === cid && Boolean(payload.working) !== working) {
      payload = { ...payload, working };
      render();
    }
    mount();
    return { cid, selectedModel: label, working, quotaVisibilityChange, mounted: Boolean(host?.isConnected), version: VERSION };
  }

  function applyTheme() {
    if (!host) return;
    const dark = document.documentElement.classList.contains('dark') || document.documentElement.getAttribute('data-theme') === 'dark' || matchMedia('(prefers-color-scheme: dark)').matches;
    host.style.setProperty('--meter-panel', dark ? '#191b20' : '#ffffff');
    host.style.setProperty('--meter-foreground', dark ? '#e4e7ec' : '#252b35');
  }

  function mount() {
    const footer = document.querySelector('.agy-composer-footer');
    const card = footer?.parentElement || document.querySelector('.surface-composer-card');
    if (!card) return;
    if (!host) {
      host = document.createElement('ag-context-meter');
      host.setAttribute('data-antigravity-context-meter', '1');
      host.style.cssText = 'display:block;width:100%;min-width:0;flex:0 0 auto;';
      shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style'); style.textContent = css; shadow.append(style);

      bar = document.createElement('div'); bar.className = 'bar';
      button = document.createElement('button'); button.className = 'meter'; button.type = 'button';
      button.setAttribute('aria-label', '查看当前会话统计与额度');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => {
        open = !open;
        if (open) tasksOpen = false;
        render();
        position();
      });

      taskButton = document.createElement('button');
      taskButton.className = 'task-trigger';
      taskButton.type = 'button';
      taskButton.hidden = true;
      taskButton.setAttribute('aria-label', '查看后台任务状态');
      taskButton.setAttribute('aria-expanded', 'false');
      taskButton.addEventListener('click', () => {
        tasksOpen = !tasksOpen;
        if (tasksOpen) open = false;
        render();
        position();
      });
      bar.append(button, taskButton);

      popover = document.createElement('section'); popover.className = 'details'; popover.hidden = true;
      popover.setAttribute('aria-label', '当前会话统计与额度');
      popover.innerHTML = `<div class="heading">账户剩余额度 <span class="quota-status">每 30 秒刷新</span><button type="button" class="close" aria-label="关闭详情">×</button></div>
        <label class="quota-toggle"><input type="checkbox">显示 Claude/GPT 额度</label>
        <p class="note preference-status" role="status" hidden>显示偏好保存失败，正在重试。</p>
        <div class="details-body"></div>`;
      detailsBody = popover.querySelector('.details-body');
      preferenceStatus = popover.querySelector('.preference-status');
      quotaToggle = popover.querySelector('input');
      quotaToggle.addEventListener('change', () => {
        showClaudeGptQuota = quotaVisibilityChange = quotaToggle.checked;
        render();
      });
      popover.querySelector('.close').addEventListener('click', () => { open = false; render(); button.focus(); });

      tasksPopover = document.createElement('section'); tasksPopover.className = 'tasks-panel'; tasksPopover.hidden = true;
      tasksPopover.setAttribute('aria-label', '当前会话后台任务');
      tasksPopover.innerHTML = `<div class="heading"><span class="heading-title">后台任务 <span class="quota-status tasks-summary"></span></span><button type="button" class="close" aria-label="关闭后台任务窗口">×</button></div><div class="tasks-body"></div>`;
      tasksSummary = tasksPopover.querySelector('.tasks-summary');
      tasksBody = tasksPopover.querySelector('.tasks-body');
      tasksPopover.querySelector('.close').addEventListener('click', () => { tasksOpen = false; render(); taskButton.focus(); });
      tasksBody.addEventListener('click', e => {
        const toggle = e.target.closest('[data-toggle-ended]');
        if (toggle) {
          endedCollapsed = !endedCollapsed;
          renderTasks();
          position();
          return;
        }
        if (e.target.closest('.task-cmd')) return;
        const item = e.target.closest('[data-task-id]');
        if (item) {
          const id = item.getAttribute('data-task-id');
          expandedTaskId = expandedTaskId === id ? null : id;
          renderTasks();
          position();
        }
      });

      tasksBody.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const item = e.target.closest('[data-task-id]');
        if (!item) return;
        e.preventDefault();
        const id = item.getAttribute('data-task-id');
        expandedTaskId = expandedTaskId === id ? null : id;
        renderTasks();
        position();
      });

      shadow.append(bar, popover, tasksPopover);
      render();
    }
    if (host.parentElement !== card) card.append(host);
  }

  function position() {
    if (!host) return;
    applyTheme();
    const r = host.getBoundingClientRect();
    const bottom = `${Math.max(12, innerHeight - r.top + 9)}px`;
    if (open && popover) {
      popover.style.left = `${Math.max(12, Math.min(r.left, innerWidth - popover.offsetWidth - 12))}px`;
      popover.style.bottom = bottom;
    }
    if (tasksOpen && tasksPopover && taskButton) {
      const tr = taskButton.getBoundingClientRect();
      const desiredLeft = tr.right - tasksPopover.offsetWidth;
      tasksPopover.style.left = `${Math.max(12, Math.min(desiredLeft, innerWidth - tasksPopover.offsetWidth - 12))}px`;
      tasksPopover.style.bottom = bottom;
    }
  }

  const row = (name, value, title) => `<div class="row"${title ? ` title="${esc(title)}"` : ''}><span>${esc(name)}</span><b>${esc(value)}</b></div>`;
  const cachePercent = p => p?.actualInput > 0 && Number.isFinite(p.cache) ? `${(p.cache / p.actualInput * 100).toFixed(1)}%` : '—';
  const quotaPercent = bucket => bucket?.disabled ? '不可用' : bucket?.remainingFraction == null ? '—' : `${(bucket.remainingFraction * 100).toFixed(1).replace(/\.0$/, '')}%`;
  const quotaClass = bucket => bucket?.remainingFraction != null && bucket.remainingFraction <= .2 ? 'quota-low' : '';
  function quotaGroups() {
    const groups = payload?.quotas?.groups || [{ id: 'gemini', label: 'Gemini' }, { id: 'third-party', label: 'Claude / GPT' }];
    return showClaudeGptQuota ? groups : groups.filter(g => g.id !== 'third-party');
  }
  function quotaInline() {
    const q = payload?.quotas;
    return `<span class="quotas">${quotaGroups().map(g => `<span class="quota-group" title="${esc(g.label)} 剩余额度：每周 ${quotaPercent(g.weekly)}，5 小时 ${quotaPercent(g.fiveHour)}">${g.label === 'Gemini' ? `<span class="icon">${icons.gemini}</span>` : '<span class="quota-name">Claude/GPT</span>'}<span><span class="muted">周</span> <b class="num ${quotaClass(g.weekly)}">${quotaPercent(g.weekly)}</b></span><span><span class="muted">5h</span> <b class="num ${quotaClass(g.fiveHour)}">${quotaPercent(g.fiveHour)}</b></span></span>`).join('')}${q?.stale ? '<span class="quota-stale">待刷新</span>' : q?.loading ? '<span class="muted">读取中</span>' : ''}</span>`;
  }
  function resetText(bucket) {
    if (bucket?.disabled) return '此额度暂不可用';
    if (bucket?.remainingFraction == null) return '暂未获取到此额度';
    if (bucket.remainingFraction >= 1) return '当前额度充足';
    if (!bucket.resetTime) return '官方未提供重置时间';
    const minutes = Math.ceil((Date.parse(bucket.resetTime) - Date.now()) / 60000);
    if (minutes <= 0) return '已到重置时间，等待官方刷新';
    const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), mins = minutes % 60;
    const relative = `${days ? days + '天 ' : ''}${hours ? hours + '小时 ' : ''}${!days && mins ? mins + '分' : ''}`.trim();
    const date = new Date(bucket.resetTime).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    return `${relative}后重置 · ${date}`;
  }
  function quotaDetails() {
    const q = payload?.quotas;
    const state = q?.stale ? ' · 显示上次数据，等待刷新' : q?.fetchedAt ? ` · ${new Date(q.fetchedAt).toLocaleTimeString('zh-CN', { hour12: false })} 更新` : ' · 读取中';
    return `<div class="quota-details">${quotaGroups().map(g => `<div class="quota-heading">${esc(g.label)}</div>${row('每周剩余', quotaPercent(g.weekly))}<div class="quota-reset">${esc(resetText(g.weekly))}</div>${row('5 小时剩余', quotaPercent(g.fiveHour))}<div class="quota-reset">${esc(resetText(g.fiveHour))}</div>`).join('')}<p class="note">同组模型共享额度，来自 Antigravity 官方额度接口${esc(state)}。</p></div>`;
  }

  function taskStatusLabel(task) {
    if (task.state === 'running') return task.isDaemon ? '运行中 · 常驻' : '运行中';
    if (task.state === 'error') return task.exitCode != null ? `已结束 · 退出码 ${task.exitCode}` : '已结束';
    if (task.state === 'stopped') return '已停止';
    return '已完成';
  }
  function taskIcon(state) {
    if (state === 'running') return icons.spin;
    if (state === 'error') return icons.error;
    if (state === 'stopped') return icons.stopped;
    return icons.done;
  }

  function renderTaskRow(task, now) {
    const isOpen = expandedTaskId === task.id;
    const isRunning = task.state === 'running';
    const sec = liveSecondsFor(task, now);
    const timeLabel = isRunning ? liveClock(sec) : endedDuration(sec);
    const startedLabel = clockTime(task.startedAt);
    const endedLabel = !isRunning ? clockTime(task.endedAt) : '';
    const timeMeta = [startedLabel ? `${startedLabel} 开始` : '', endedLabel ? `${endedLabel} 结束` : ''].filter(Boolean).join(' · ');
    return `<div class="task-item is-${task.state}" data-task-id="${esc(task.id)}" role="button" tabindex="0" aria-expanded="${String(isOpen)}">
      <div class="task-item-head">
        <div class="task-item-left">
          <span class="task-ico st-${task.state}">${taskIcon(task.state)}</span>
          <span class="task-title" title="${esc(task.title)}">${esc(task.title)}</span>
          ${task.isDaemon ? '<span class="task-tag">常驻</span>' : ''}
        </div>
        <span class="task-time"${isRunning ? ` data-live-task-id="${esc(task.id)}"` : ''}>${esc(timeLabel)}</span>
      </div>
      ${isOpen ? `<div class="task-detail">
        <div class="task-meta"><span>${esc(taskStatusLabel(task))}</span><span>${esc(timeMeta || (isRunning ? '正在后台执行' : `耗时 ${timeLabel}`))}</span></div>
        ${task.command ? `<div class="task-cmd">${esc(task.command)}</div>` : ''}
      </div>` : ''}
    </div>`;
  }

  function renderTasks() {
    if (!taskButton || !tasksPopover || !tasksBody) return;
    const bt = payload?.backgroundTasks;
    const items = bt?.items || [];
    const total = bt?.total || 0;
    const running = bt?.running || 0;
    const error = bt?.error || 0;

    if (total === 0) {
      if (tasksOpen) tasksOpen = false;
      taskButton.hidden = true;
      taskButton.setAttribute('aria-expanded', 'false');
      tasksPopover.hidden = true;
      renderedTasksSignature = '';
      return;
    }

    const stableItems = items.map(t => ({
      id: t.id, state: t.state, title: t.title, command: t.command,
      isDaemon: t.isDaemon, exitCode: t.exitCode, startedAt: t.startedAt, endedAt: t.endedAt,
      elapsed: t.state === 'running' ? null : (Number.isFinite(t.elapsedSeconds) ? Math.round(t.elapsedSeconds) : null),
    }));
    const sig = JSON.stringify([currentId, tasksOpen, expandedTaskId, endedCollapsed, total, running, error, stableItems]);
    if (sig === renderedTasksSignature) {
      tickLiveTasks();
      if (tasksOpen) position();
      return;
    }
    renderedTasksSignature = sig;

    const now = Date.now();
    taskButton.hidden = false;
    taskButton.setAttribute('aria-expanded', String(tasksOpen));

    if (running > 0) {
      const runningItems = items.filter(t => t.state === 'running');
      const activeSec = runningItems.reduce((max, t) => {
        const s = liveSecondsFor(t, now);
        return s == null ? max : (max == null ? s : Math.max(max, s));
      }, bt?.activeSeconds ?? null);
      taskButton.className = 'task-trigger is-running';
      taskButton.innerHTML = `<span class="task-ico">${icons.spin}</span><span>后台 ${running}</span><span class="num" data-live-badge>${esc(liveClock(activeSec))}</span>`;
      const names = runningItems.map(t => t.title).join('；');
      taskButton.title = `${running} 个后台任务正在运行：${names}（点击展开）`;
      taskButton.setAttribute('aria-label', `${running} 个后台任务正在运行，点击展开详情`);
    } else {
      taskButton.className = 'task-trigger is-idle';
      taskButton.innerHTML = `<span class="task-ico">${icons.done}</span><span>后台空闲</span>`;
      taskButton.title = `当前会话 ${total} 个后台任务已全部结束（点击查看耗时与命令）`;
      taskButton.setAttribute('aria-label', `${total} 个后台任务已全部结束，点击查看`);
    }

    tasksPopover.hidden = !tasksOpen;
    if (!tasksOpen) return;

    const scrollTop = tasksPopover.scrollTop;
    tasksSummary.textContent = running > 0
      ? `${running} 运行中 · 共 ${total} 项`
      : `共 ${total} 项均已结束`;

    const activeList = items.filter(t => t.state === 'running');
    const endedList = items.filter(t => t.state !== 'running');

    const activeHtml = activeList.length
      ? `<div class="tasks-list">${activeList.map(t => renderTaskRow(t, now)).join('')}</div>`
      : `<div class="tasks-empty">当前没有运行中的任务</div>`;

    const endedHtml = endedList.length
      ? `<div class="tasks-ended">
          <button type="button" class="tasks-ended-toggle" data-toggle-ended="1" aria-expanded="${String(!endedCollapsed)}">
            <span>${endedCollapsed ? '▸' : '▾'} 已结束 (${endedList.length})</span>
            <span>点击条目看命令</span>
          </button>
          ${endedCollapsed ? '' : `<div class="tasks-list">${endedList.map(t => renderTaskRow(t, now)).join('')}</div>`}
        </div>`
      : '';

    tasksBody.innerHTML = `${activeHtml}${endedHtml}`;
    tasksPopover.scrollTop = scrollTop;
    position();
  }

  function tickLiveTasks() {
    const items = payload?.backgroundTasks?.items;
    if (!items?.length || !shadow) return;
    const runningItems = items.filter(t => t.state === 'running');
    if (!runningItems.length) return;
    const now = Date.now();
    let maxSec = null;
    for (const task of runningItems) {
      const sec = liveSecondsFor(task, now);
      if (sec != null) maxSec = maxSec == null ? sec : Math.max(maxSec, sec);
      const rowEl = shadow.querySelector(`[data-live-task-id="${CSS.escape(task.id)}"]`);
      if (rowEl) rowEl.textContent = liveClock(sec);
    }
    const badgeEl = shadow.querySelector('[data-live-badge]');
    if (badgeEl) badgeEl.textContent = liveClock(maxSec);
  }

  function render() {
    if (!button) return;
    renderTasks();
    const p = payload;
    const meterPayload = p ? { ...p, updatedAt: 0, backgroundTasks: undefined } : null;
    const signature = JSON.stringify([currentId, open, showClaudeGptQuota, quotaVisibilityChange, meterPayload, open ? Math.floor(Date.now() / 60000) : 0]);
    if (signature === renderedSignature) { if (open) position(); return; }
    renderedSignature = signature;
    const elapsed = workDuration(p?.workSeconds);
    const workInline = `<span class="group" title="当前会话 Agent 累计工作时长，包含模型等待、生成和工具执行"><span class="icon">${icons.duration}</span><span class="num">${elapsed}</span></span>`;
    const showMetrics = Boolean(p && (p.hasData || (currentId && p.hasEstimate)));
    const speedDisplay = Number.isFinite(p?.speed) ? `${p.speedEstimated ? '~' : ''}${rate(p.speed)}` : '—';
    const contextDisplay = p
      ? `${p.used == null ? '—' : `${p.usedEstimated ? '~' : ''}${fmt(p.used)}`} / ${fmt(p.limit || null)}`
      : '— / —';

    function contextTitle(data) {
      if (data.contextSource === 'cold-estimate') {
        return `预估上下文：约 ${exact(data.used)} / ${exact(data.limit || null)} tokens（同模型冷启动基线 + 本轮输入估算，首次请求完成后自动校准）`;
      }
      if (data.contextSource === 'turn-estimate') {
        return `预估上下文：约 ${exact(data.used)} / ${exact(data.limit || null)} tokens（上次实测 ${exact(data.exactUsed)} + 本轮新增估算 ${exact(data.pendingTokens)}，本次请求完成后自动校准）`;
      }
      if (data.contextSource === 'platform-estimate') {
        return `预估上下文：约 ${exact(data.used)} / ${exact(data.limit || null)} tokens（尚未获取到模型实际输入统计，暂以平台本地估算兜底）`;
      }
      if (data.used == null && data.limit > 0) {
        return `上下文预算：${exact(data.limit)} tokens（首次请求完成后显示实际占用）`;
      }
      return `上下文：已用 ${exact(data.used)} / 总量 ${exact(data.limit || null)} tokens`;
    }

    function speedMeta(data) {
      const modelName = data.selectedModel || data.model;
      if (data.speedSource === 'session') {
        return {
          title: ['会话生成均速', modelName, `${exact(data.speedSampleCount)} 次有效请求`].filter(Boolean).join(' · '),
          spoken: `${data.speed.toFixed(1)} tokens 每秒`,
        };
      }
      if (data.speedSource === 'session-short') {
        return {
          title: ['暂估生成速度', modelName, `基于本会话 ${exact(data.shortSpeedSampleCount)} 次短请求，待较长回复校准`].filter(Boolean).join(' · '),
          spoken: `约 ${data.speed.toFixed(1)} tokens 每秒（短样本暂估）`,
        };
      }
      if (data.speedSource === 'baseline') {
        return {
          title: ['近期参考均速', modelName, `基于同模型近期 ${exact(data.baselineSpeedSampleCount)} 次请求，待本会话样本更新`].filter(Boolean).join(' · '),
          spoken: `约 ${data.speed.toFixed(1)} tokens 每秒（同模型近期参考）`,
        };
      }
      return {
        title: ['会话生成均速', modelName, '暂无有效计时'].filter(Boolean).join(' · '),
        spoken: '暂无有效计时',
      };
    }

    if (!showMetrics) {
      const label = p?.error ? '指标正在重连' : currentId ? '等待请求数据' : '新会话';
      const budgetHint = !currentId && p?.limit > 0 ? `<span class="muted"> · ${fmt(p.limit)}</span>` : '';
      const newChatTitle = !currentId && p?.limit > 0
        ? `当前所选模型 ${p.selectedModel || ''} 上下文预算 ${exact(p.limit)} tokens${Number.isFinite(p.speed) ? `，近期参考均速约 ${rate(p.speed)}` : ''}`
        : label;
      button.innerHTML = `<span class="group" title="${esc(newChatTitle)}"><span class="icon${p?.error ? ' stale' : ''}">${icons.context}</span><span class="pending">${label}${budgetHint}</span></span>${currentId ? workInline : ''}`;
      button.setAttribute('aria-label', currentId ? `${label}。Agent 累计工作时长 ${elapsed}。点击查看详情` : `${label}。点击查看详情`);
    } else {
      const severity = p.percent >= 90 ? 'critical' : p.percent >= 75 ? 'warn' : '';
      const sp = speedMeta(p);
      const cacheTitle = p.hasData
        ? `最近一次请求缓存命中率 ${cachePercent(p)}：缓存读取 ${exact(p.cache)} / 总输入 ${exact(p.actualInput)} tokens`
        : '首次模型请求完成后显示缓存命中率';
      const ctxEstClass = p.usedEstimated || p.used == null ? ' est' : '';
      const spdEstClass = p.speedEstimated ? ' est' : '';
      button.innerHTML = `
        <span class="group ${severity}" title="${esc(contextTitle(p))}"><span class="icon${p.error ? ' stale' : p.working ? ' busy' : ''}">${icons.context}</span><span class="num${ctxEstClass}">${contextDisplay}</span></span>
        <span class="group" title="${esc(cacheTitle)}"><span class="icon">${icons.cache}</span><span class="num">${cachePercent(p)}</span></span>
        ${workInline}
        <span class="group" title="${esc(sp.title)}"><span class="icon">${icons.speed}</span><span class="num${spdEstClass}">${speedDisplay}</span></span>`;
      button.setAttribute('aria-label', `${p.usedEstimated ? '预估上下文约' : '上下文'} ${exact(p.used)} / ${exact(p.limit || null)} tokens。缓存命中率 ${cachePercent(p)}。Agent 累计工作时长 ${elapsed}。生成均速 ${sp.spoken}。点击查看详情`);
    }
    const main = button.innerHTML;
    button.innerHTML = `<span class="summary">${main}</span>${quotaInline()}<span class="chevron" aria-hidden="true">⌃</span>`;
    button.setAttribute('aria-label', `${button.getAttribute('aria-label')}。剩余额度：${quotaGroups().map(g => `${g.label} 每周 ${quotaPercent(g.weekly)}、5 小时 ${quotaPercent(g.fiveHour)}`).join('；')}${p?.quotas?.stale ? '。额度等待刷新' : ''}`);
    button.setAttribute('aria-expanded', String(open));
    popover.hidden = !open;
    quotaToggle.checked = showClaudeGptQuota;
    if (!open) return;
    preferenceStatus.hidden = quotaVisibilityChange === null || !p?.preferenceError;
    if (!p?.hasData) {
      const modelHeader = p?.selectedModel ? `<div class="model">${esc(p.selectedModel)}${p.working ? ' · 执行中' : ''}</div>` : '';
      const estRows = currentId && p?.hasEstimate
        ? `${row('Agent 累计工作时长', elapsed)}
           ${row('上下文占用（预估）', `${p.used == null ? '—' : `~${exact(p.used)}`} / ${exact(p.limit || null)} tokens`)}
           ${row('窗口使用率（预估）', p.percent == null ? (p.limit > 0 ? '—' : '上限待确认') : `~${p.percent.toFixed(1)}%`)}
           ${row('缓存命中率', '—')}
           ${row(p.speedSource === 'baseline' ? '生成均速（近期参考）' : '会话生成均速', speedDisplay)}
           ${p.speedSource === 'baseline' ? row('同模型近期参考样本', `${exact(p.baselineSpeedSampleCount)} 次`) : ''}
           <div class="note">首轮请求尚未返回，当前先显示同模型近期基线与本轮输入的预估值，请求完成后自动刷新为官方精确统计。${p.error ? ' 连接暂时中断，当前显示最后一次预估。' : ''}</div>`
        : `${currentId ? row('Agent 累计工作时长', elapsed) : ''}
           ${p?.limit > 0 ? row('模型上下文预算', `${exact(p.limit)} tokens`) : ''}
           ${p?.speedSource === 'baseline' ? row('同模型近期参考均速', `~${rate(p.speed)}`) : ''}
           <div class="note">${currentId ? '首次模型请求完成后显示官方 Token 统计。' : '发送消息后即刻显示预估上下文与参考速度，首次请求完成后刷新为精确统计。'}</div>`;
      detailsBody.innerHTML = `${quotaDetails()}<div class="section"><div class="heading">当前会话</div>${modelHeader}${estRows}</div>`;
      position();
      return;
    }
    const scrollTop = popover.scrollTop;
    const contextRowLabel = p.usedEstimated ? '上下文占用（预估）' : '上下文占用';
    const contextRowValue = `${p.usedEstimated ? '~' : ''}${exact(p.used)} / ${exact(p.limit || null)} tokens`;
    const speedRowLabel = p.speedSource === 'session-short'
      ? '生成均速（短样本暂估）'
      : p.speedSource === 'baseline'
        ? '生成均速（近期参考）'
        : '会话生成均速';
    const speedSampleRow = p.speedSource === 'session'
      ? row('有效样本数', `${exact(p.speedSampleCount)} 次`)
      : p.speedSource === 'session-short'
        ? row('本会话短样本数', `${exact(p.shortSpeedSampleCount)} 次（待长回复校准）`)
        : p.speedSource === 'baseline'
          ? row('同模型近期参考样本', `${exact(p.baselineSpeedSampleCount)} 次`)
          : row('有效样本数', '0 次');
    const contextEstimateNote = p.contextSource === 'platform-estimate'
      ? ' 当前请求尚未返回模型输入统计，暂以平台本地估算兜底。'
      : (p.usedEstimated
        ? ` 当前包含未入账新增输入估算（上次实测 ${exact(p.exactUsed)} + 约 ${exact(p.pendingTokens)}），本次请求完成后自动校准。`
        : '');
    const speedNote = p.speedSource === 'baseline'
      ? '当前模型档位在本会话尚无有效样本，暂以同模型近期跨会话均速作为参考，获得本会话样本后自动切换。'
      : p.speedSource === 'session-short'
        ? '当前仅收集到较短的流式请求，先以短样本暂估速度，出现 2 秒以上流式回复后自动切换为正式均速。'
        : '均速按当前模型和思考档位的总输出（含思考）与流式耗时计算。计时过短或缺失的请求跳过，首 token 等待单独显示。';
    detailsBody.innerHTML = `${quotaDetails()}
      <div class="section">
        <div class="heading">当前会话</div>
        <div class="model">${esc(p.selectedModel || p.model)}${p.working ? ' · 执行中' : ''}</div>
        ${row('Agent 累计工作时长', elapsed)}
        ${row(contextRowLabel, contextRowValue)}
        ${row('窗口使用率', p.percent == null ? '上限待确认' : `${p.usedEstimated ? '~' : ''}${p.percent.toFixed(1)}%`)}
        ${row('最近请求实际输入', `${exact(p.actualInput)} tokens`)}
        ${row('其中缓存读取', `${exact(p.cache)} tokens`)}
        ${row('缓存命中率（最近请求）', cachePercent(p), '缓存读取 ÷（新增输入 + 缓存读取），按输入 token 占比计算。')}
        <div class="section">
          ${row('本轮总输出', `${exact(p.turnOutput)} tokens`)}
          ${row('思考 / 响应与工具', `${exact(p.turnThinking)} / ${exact(p.turnResponse)}`)}
          ${row('本轮模型请求', `${p.turnRequestCount} 次`)}
        </div>
        <div class="section">
          ${row(speedRowLabel, speedDisplay)}
          ${speedSampleRow}
          ${row('最近一次生成速度', rate(p.latestSpeed))}
          ${row('最近首 token 等待', seconds(p.ttft))}
          ${row('最近流式输出耗时', seconds(p.stream))}
          ${row('最近一次总输出', p.latestOutput == null ? '—' : `${exact(p.latestOutput)} tokens`)}
        </div>
        <div class="section">
          ${row('会话累计输出', `${exact(p.sessionOutput)} tokens`)}
          ${row('会话模型请求', `${p.requestCount} 次`)}
        </div>
        <p class="note">${esc(speedNote)}</p>
        <p class="note">上下文以模型最近请求实际回报的总输入（新增输入 + 缓存读取，含系统与工具开销）为准，未返回时以平台估算兜底。${esc(contextEstimateNote)}${p.modelChanged ? ` 上下文用量与缓存来自 ${esc(p.model)} 的最近请求。` : ''}${p.error ? ' 连接暂时中断，当前显示最后一次数据。' : ''}</p>
        <p class="note">本机只读 · ${new Date(p.updatedAt || Date.now()).toLocaleTimeString('zh-CN', { hour12: false })} 更新</p>
      </div>`;
    popover.scrollTop = scrollTop;
    position();
  }

  const outside = e => {
    if ((open || tasksOpen) && !e.composedPath().includes(host)) {
      open = false;
      tasksOpen = false;
      render();
    }
  };
  const keydown = e => {
    if ((open || tasksOpen) && e.key === 'Escape') {
      const focusTarget = tasksOpen ? taskButton : button;
      open = false;
      tasksOpen = false;
      render();
      e.stopPropagation();
      focusTarget?.focus();
    }
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keydown, true);
  window.addEventListener('resize', position);
  const heartbeat = setInterval(() => {
    inspect();
    tickLiveTasks();
    if (payload && Date.now() - payload.updatedAt > 7000 && !payload.error) { payload.error = true; render(); }
  }, 600);
  window[KEY] = {
    version: VERSION,
    inspect,
    update(p) {
      inspect();
      if (p.showClaudeGptQuota === quotaVisibilityChange) quotaVisibilityChange = null;
      showClaudeGptQuota = quotaVisibilityChange ?? (p.showClaudeGptQuota !== false);
      if (p.modelMeta) lastModelMeta = p.modelMeta;
      if (p.cid && (p.hasData || p.hasEstimate)) {
        payloadCache.delete(p.cid);
        payloadCache.set(p.cid, p);
        while (payloadCache.size > 12) payloadCache.delete(payloadCache.keys().next().value);
      }
      if (p.cid === currentId) payload = p;
      render();
    },
    remove() {
      clearInterval(heartbeat);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keydown, true);
      window.removeEventListener('resize', position);
      host?.remove();
      delete window[KEY];
    },
  };
  inspect();
})();
