(() => {
  const KEY = '__antigravityContextMeterV1';
  const VERSION = '1.5.1';
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();
  let host, shadow, button, popover, currentId = '', payload = null, open = false, renderedSignature = '';
  let detailsBody, quotaToggle, preferenceStatus;
  let showClaudeGptQuota = true, quotaVisibilityChange = null;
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
  const icons = {
    context: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 14 5 8 8 2 5 8 2ZM2 8l6 3 6-3M2 11l6 3 6-3"/></svg>',
    cache: '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="3.5" rx="5" ry="2"/><path d="M3 3.5v9c0 1.1 2.2 2 5 2s5-.9 5-2v-9M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/></svg>',
    duration: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/></svg>',
    speed: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9 1-6 8h4l-1 6 7-9H9V1Z"/></svg>',
    gemini: '<svg viewBox="0 0 16 16" aria-hidden="true" class="gemini"><path d="M8 0C7.15 5.6 5.6 7.15 0 8c5.6.85 7.15 2.4 8 8 .85-5.6 2.4-7.15 8-8C10.4 7.15 8.85 5.6 8 0Z"/></svg>',
  };
  const css = `
    :host{display:block;width:100%;min-width:0;flex:0 0 auto;box-sizing:border-box;color:inherit;font:11px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
    *{box-sizing:border-box}button{font:inherit;color:inherit} .meter{width:100%;border:0;border-top:1px solid color-mix(in srgb,currentColor 10%,transparent);background:transparent;display:flex;align-items:center;flex-wrap:nowrap;gap:12px;padding:7px 2px 3px;cursor:pointer;text-align:left;opacity:.83;border-radius:0;white-space:nowrap;overflow-x:auto;scrollbar-width:none}.meter::-webkit-scrollbar{display:none}
    .meter:hover,.meter:focus-visible{opacity:1;outline:none}.meter:focus-visible{box-shadow:0 0 0 2px #729cff66}
    .summary,.quotas{display:inline-flex;width:auto;align-items:center;flex-wrap:nowrap;flex:0 0 auto;gap:12px}.quotas{padding-left:12px;border-left:1px solid color-mix(in srgb,currentColor 14%,transparent)}.quota-group{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.quota-group + .quota-group{padding-left:12px;border-left:1px solid color-mix(in srgb,currentColor 14%,transparent)}.quota-name{font-weight:550;opacity:.85}.quota-low{color:#ba5059}.quota-heading{font-size:11px;font-weight:600;margin:8px 0 3px}.quota-reset{font-size:10px;opacity:.6;margin:-2px 0 6px;line-height:1.5}.quota-details{margin-bottom:12px}.quota-status{opacity:.55;font-weight:400;font-size:10px}.quota-stale{color:#a9752b}
    .group{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}.muted{opacity:.62}.num{font-variant-numeric:tabular-nums;font-weight:550}.icon{display:inline-flex;align-items:center;opacity:.65;flex:0 0 auto}.icon svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}.icon .gemini{fill:#6487d9;stroke:none;width:14px;height:14px}.warn .icon{color:#c78a35;opacity:1}.critical .icon{color:#d05d65;opacity:1}.icon.busy{color:#6e9df4;animation:pulse 1.6s ease-in-out infinite}.icon.stale{color:#c78a35}@keyframes pulse{50%{opacity:.35}}
    .details{position:fixed;z-index:2147483600;width:min(370px,calc(100vw - 24px));border:1px solid color-mix(in srgb,currentColor 15%,transparent);background:var(--meter-panel,#202124);color:var(--meter-foreground,#ececec);box-shadow:0 10px 40px #0003;border-radius:12px;padding:15px 16px;font-size:12px;line-height:1.6;max-height:min(560px,80vh);overflow:auto}
    .details[hidden]{display:none}.heading{font-size:13px;font-weight:650;margin-bottom:5px;display:flex;justify-content:space-between;align-items:center}.close{border:0;background:transparent;cursor:pointer;font-size:18px;opacity:.6;padding:0 3px}.model{opacity:.6;font-size:11px;overflow-wrap:anywhere;margin-bottom:10px}.row{display:flex;justify-content:space-between;align-items:baseline;gap:15px;margin:5px 0}.row span:first-child{opacity:.65}.row b{font-weight:500;font-variant-numeric:tabular-nums;text-align:right}.section{border-top:1px solid color-mix(in srgb,currentColor 12%,transparent);margin-top:11px;padding-top:8px}.note{font-size:10px;opacity:.6;margin:9px 0 0}.pending{opacity:.65}.chevron{margin-left:auto;opacity:.4}.badge{font-size:10px;opacity:.6}
    .quota-toggle{display:flex;align-items:center;gap:6px;min-height:24px;width:fit-content;max-width:100%;cursor:pointer}.quota-toggle input{margin:0;accent-color:#6487d9}.preference-status{margin:0}
    @media(prefers-reduced-motion:reduce){.icon.busy{animation:none}}
  `;
  function inspect() {
    const cid = location.pathname.match(/\/c\/([0-9a-f-]{36})/i)?.[1] || '';
    const model = document.querySelector('[data-testid="model-selector-trigger"]') || document.querySelector('[aria-label^="Select model, current:"]');
    const label = model?.getAttribute('aria-label')?.replace(/^Select model, current:\s*/i, '') || model?.textContent?.trim() || '';
    const working = Boolean(document.querySelector('[data-testid="input-cancel-button"],.agy-composer-footer button[aria-label^="Stop generation"]'));
    if (cid !== currentId) { currentId = cid; payload = payload?.quotas ? { quotas: payload.quotas, updatedAt: payload.updatedAt } : null; open = false; render(); }
    mount();
    return { cid, selectedModel: label, working, quotaVisibilityChange, mounted: Boolean(host?.isConnected), version: VERSION };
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
      button = document.createElement('button'); button.className = 'meter'; button.type = 'button';
      button.setAttribute('aria-label', '查看当前会话统计与额度');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => { open = !open; render(); position(); });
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
      shadow.append(button, popover);
      render();
    }
    if (host.parentElement !== card) card.append(host);
  }
  function position() {
    if (!open || !host) return;
    const r = host.getBoundingClientRect();
    popover.style.left = `${Math.max(12, Math.min(r.left, innerWidth - popover.offsetWidth - 12))}px`;
    popover.style.bottom = `${Math.max(12, innerHeight - r.top + 9)}px`;
    const dark = document.documentElement.classList.contains('dark') || document.documentElement.getAttribute('data-theme') === 'dark' || matchMedia('(prefers-color-scheme: dark)').matches;
    host.style.setProperty('--meter-panel', dark ? '#191b20' : '#ffffff');
    host.style.setProperty('--meter-foreground', dark ? '#e4e7ec' : '#252b35');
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
    const date = new Date(bucket.resetTime).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false });
    return `${relative}后重置 · ${date}`;
  }
  function quotaDetails() {
    const q = payload?.quotas;
    const state = q?.stale ? ' · 显示上次数据，等待刷新' : q?.fetchedAt ? ` · ${new Date(q.fetchedAt).toLocaleTimeString('zh-CN',{hour12:false})} 更新` : ' · 读取中';
    return `<div class="quota-details">${quotaGroups().map(g => `<div class="quota-heading">${esc(g.label)}</div>${row('每周剩余',quotaPercent(g.weekly))}<div class="quota-reset">${esc(resetText(g.weekly))}</div>${row('5 小时剩余',quotaPercent(g.fiveHour))}<div class="quota-reset">${esc(resetText(g.fiveHour))}</div>`).join('')}<p class="note">同组模型共享额度，来自 Antigravity 官方额度接口${esc(state)}。</p></div>`;
  }
  function render() {
    if (!button) return;
    const p = payload;
    const signature = JSON.stringify([currentId, open, showClaudeGptQuota, quotaVisibilityChange, p ? { ...p, updatedAt: 0 } : null, open ? Math.floor(Date.now() / 60000) : 0]);
    if (signature === renderedSignature) { if (open) position(); return; }
    renderedSignature = signature;
    const elapsed = workDuration(p?.workSeconds);
    const workInline = `<span class="group" title="当前会话 Agent 累计工作时长，包含模型等待、生成和工具执行"><span class="icon">${icons.duration}</span><span class="num">${elapsed}</span></span>`;
    if (!p?.hasData) {
      const label = p?.error ? '指标正在重连' : currentId ? '等待请求数据' : '新会话';
      button.innerHTML = `<span class="group"><span class="icon${p?.error ? ' stale' : ''}">${icons.context}</span><span class="pending">${label}</span></span>${currentId ? workInline : ''}`;
      button.setAttribute('aria-label', currentId ? `${label}。Agent 累计工作时长 ${elapsed}。点击查看详情` : `${label}。点击查看详情`);
    } else {
      const severity = p.percent >= 90 ? 'critical' : p.percent >= 75 ? 'warn' : '';
      const sampleLabel = p.speedSampleCount ? `${exact(p.speedSampleCount)} 次有效请求` : '暂无有效计时';
      const speedTitle = ['会话生成均速', p.selectedModel || p.model, sampleLabel].filter(Boolean).join(' · ');
      button.innerHTML = `
        <span class="group ${severity}" title="上下文：已用 ${exact(p.used)} / 总量 ${exact(p.limit || null)} tokens"><span class="icon${p.error ? ' stale' : p.working ? ' busy' : ''}">${icons.context}</span><span class="num">${fmt(p.used)} / ${fmt(p.limit || null)}</span></span>
        <span class="group" title="最近一次请求缓存命中率 ${cachePercent(p)}：缓存读取 ${exact(p.cache)} / 总输入 ${exact(p.actualInput)} tokens"><span class="icon">${icons.cache}</span><span class="num">${cachePercent(p)}</span></span>
        ${workInline}
        <span class="group" title="${esc(speedTitle)}"><span class="icon">${icons.speed}</span><span class="num">${rate(p.speed)}</span></span>`;
      button.setAttribute('aria-label', `上下文 ${exact(p.used)} / ${exact(p.limit || null)} tokens。缓存命中率 ${cachePercent(p)}。Agent 累计工作时长 ${elapsed}。会话生成均速 ${p.speed == null ? '暂无有效计时' : p.speed.toFixed(1) + ' tokens 每秒'}。点击查看详情`);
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
      detailsBody.innerHTML = `${quotaDetails()}<div class="section"><div class="heading">当前会话</div>${currentId ? row('Agent 累计工作时长', elapsed) : ''}<div class="note">首次模型请求完成后显示 Token 统计。</div></div>`;
      position();
      return;
    }
    const scrollTop = popover.scrollTop;
    detailsBody.innerHTML = `${quotaDetails()}
      <div class="section">
        <div class="heading">当前会话</div>
        <div class="model">${esc(p.selectedModel || p.model)}${p.working ? ' · 执行中' : ''}</div>
        ${row('Agent 累计工作时长', elapsed)}
        ${row('上下文占用', `${exact(p.used)} / ${exact(p.limit || null)} tokens`)}
        ${row('窗口使用率', p.percent == null ? '上限待确认' : `${p.percent.toFixed(1)}%`)}
        ${row('最近请求实际输入', `${exact(p.actualInput)} tokens`)}
        ${row('其中缓存读取', `${exact(p.cache)} tokens`)}
        ${row('缓存命中率（最近请求）', cachePercent(p), '缓存读取 ÷（新增输入 + 缓存读取），按输入 token 占比计算。')}
        <div class="section">
          ${row('本轮总输出', `${exact(p.turnOutput)} tokens`)}
          ${row('思考 / 响应与工具', `${exact(p.turnThinking)} / ${exact(p.turnResponse)}`)}
          ${row('本轮模型请求', `${p.turnRequestCount} 次`)}
        </div>
        <div class="section">
          ${row('会话生成均速', rate(p.speed))}
          ${row('有效样本数', `${exact(p.speedSampleCount)} 次`)}
          ${row('最近一次生成速度', rate(p.latestSpeed))}
          ${row('最近首 token 等待', seconds(p.ttft))}
          ${row('最近流式输出耗时', seconds(p.stream))}
          ${row('最近一次总输出', p.latestOutput == null ? '—' : `${exact(p.latestOutput)} tokens`)}
        </div>
        <div class="section">
          ${row('会话累计输出', `${exact(p.sessionOutput)} tokens`)}
          ${row('会话模型请求', `${p.requestCount} 次`)}
        </div>
        <p class="note">均速按当前模型和思考档位的总输出（含思考）与流式耗时计算。计时过短或缺失的请求跳过，首 token 等待单独显示。</p>
        <p class="note">上下文使用平台最近请求的估算，包含系统与工具开销。${p.modelChanged ? ` 上下文用量与缓存来自 ${esc(p.model)} 的最近请求。` : ''}${p.error ? ' 连接暂时中断，当前显示最后一次数据。' : ''}</p>
        <p class="note">本机只读 · ${new Date(p.updatedAt || Date.now()).toLocaleTimeString('zh-CN', { hour12: false })} 更新</p>
      </div>`;
    popover.scrollTop = scrollTop;
    position();
  }
  const outside = e => { if (open && !e.composedPath().includes(host)) { open = false; render(); } };
  const keydown = e => { if (open && e.key === 'Escape') { open = false; render(); e.stopPropagation(); button?.focus(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keydown, true);
  window.addEventListener('resize', position);
  const heartbeat = setInterval(() => {
    inspect();
    if (payload && Date.now() - payload.updatedAt > 7000 && !payload.error) { payload.error = true; render(); }
  }, 600);
  window[KEY] = {
    version: VERSION,
    inspect,
    update(p) {
      inspect();
      if (p.showClaudeGptQuota === quotaVisibilityChange) quotaVisibilityChange = null;
      showClaudeGptQuota = quotaVisibilityChange ?? (p.showClaudeGptQuota !== false);
      if (p.cid === currentId) payload = p;
      render();
    },
    remove() { clearInterval(heartbeat); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', keydown, true); window.removeEventListener('resize', position); host?.remove(); delete window[KEY]; },
  };
  inspect();
})();
