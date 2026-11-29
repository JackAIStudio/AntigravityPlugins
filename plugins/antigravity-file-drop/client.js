(() => {
  const KEY = '__antigravityFileDropV1';
  const VERSION = '1.0.0';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();

  const MIME_CIDER = 'application/context-scope-item-cider';
  const SIZE_LIMITS = {
    PDF_BYTES: 10 * 1024 * 1024,
    DOCUMENT_BYTES: 10 * 1024 * 1024,
    TEXT_BYTES: 1 * 1024 * 1024,
    AUDIO_BYTES: 20 * 1024 * 1024,
    ZIP_BYTES: 20 * 1024 * 1024,
    GENERAL_BYTES: 20 * 1024 * 1024,
  };

  const INLINE_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/svg+xml',
    'image/webp',
  ]);

  const DOCUMENT_MIMES = new Set([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.ms-powerpoint',
  ]);
  const DOCUMENT_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);

  const ZIP_MIMES = new Set([
    'application/zip',
    'application/x-zip-compressed',
    'application/x-zip',
  ]);

  const AUDIO_MIMES = new Set([
    'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave',
    'audio/mp3', 'audio/mpeg', 'audio/m4a', 'audio/mp4',
    'audio/aac', 'audio/ogg', 'audio/flac', 'audio/opus',
    'audio/l16', 'audio/webm',
  ]);
  const AUDIO_EXTS = new Set(['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'weba']);

  const TEXT_MIMES = new Set([
    'text/plain', 'text/csv', 'text/markdown', 'text/html', 'text/css',
    'text/javascript', 'text/x-typescript', 'text/x-python', 'text/xml',
    'application/xml', 'application/json',
  ]);
  const TEXT_EXTS = new Set([
    'txt', 'csv', 'json', 'jsonc', 'jsonl', 'md', 'markdown', 'html', 'htm', 'css',
    'scss', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'py',
    'xml', 'go', 'rs', 'java', 'kt', 'kts', 'cs', 'c', 'cc', 'cpp', 'cxx', 'h',
    'hh', 'hpp', 'swift', 'rb', 'php', 'sh', 'bash', 'zsh', 'ps1', 'sql', 'yaml',
    'yml', 'toml', 'proto', 'graphql', 'gql', 'vue', 'svelte', 'astro', 'lua', 'r',
    'dart', 'scala', 'gradle',
  ]);

  const CHECK_POINTS_MS = [140, 320, 650, 1100, 1800];
  const FAST_REJECT_MIN_MS = 120;
  const NON_ASYNC_SETTLE_MS = 450;
  const ASYNC_SETTLE_MS = 1800;
  const ZIP_AFTER_END_MS = 450;
  const ZIP_MAX_WAIT_MS = 15000;

  let state = { supported: true, message: '' };
  let removed = false;
  let totalDropsObserved = 0;
  let totalInserted = 0;
  let lastInsertedPaths = [];
  const activeTransactions = new Set();

  function normalizeAbsolutePath(rawPath) {
    if (typeof rawPath !== 'string') return '';
    const cleaned = rawPath.replace(/[\r\n\0]+/g, '');
    if (!cleaned) return '';
    if (cleaned === '/') return '/';
    return cleaned.replace(/\/+$/, '');
  }

  function isAbsoluteLocalPath(value) {
    return typeof value === 'string' && (/^\//.test(value) || /^[a-zA-Z]:[\\/]/.test(value));
  }

  function formatQuotedPath(absPath) {
    const cleaned = typeof absPath === 'string' ? absPath.replace(/[\r\n\0]+/g, '') : '';
    if (!cleaned) return '';
    if (cleaned.includes('"') && !cleaned.includes("'")) return `'${cleaned}'`;
    return `"${cleaned}"`;
  }

  function fileUriToPath(uri) {
    if (typeof uri !== 'string') return '';
    const trimmed = uri.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('/')) return normalizeAbsolutePath(trimmed);
    if (!/^file:\/\//i.test(trimmed)) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'file:') return '';
      return normalizeAbsolutePath(decodeURIComponent(parsed.pathname));
    } catch {
      return '';
    }
  }

  function sanitizeDisplayName(name = '') {
    const base = String(name).replaceAll('\\', '/').split('/').pop() ?? '';
    return Array.from(base.trim(), ch => (/\p{Cc}/u.test(ch) ? '' : /[\s%]/u.test(ch) ? '_' : ch)).join('');
  }

  function getExtension(name = '') {
    const idx = String(name).lastIndexOf('.');
    return idx > 0 ? String(name).slice(idx + 1).toLowerCase() : '';
  }

  function getBaseMime(type = '') {
    return String(type).split(';')[0].trim().toLowerCase();
  }

  function isAsyncMediaCandidate(item) {
    if (!item || item.isDirectory) return false;
    const mime = getBaseMime(item.type);
    const ext = getExtension(item.name);
    if (INLINE_IMAGE_MIMES.has(mime) || mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) {
      return true;
    }
    if ((mime === 'video/mp4' || mime === 'video/webm' || ext === 'mp4' || ext === 'webm') && (item.size ?? 0) <= SIZE_LIMITS.GENERAL_BYTES) {
      return true;
    }
    return false;
  }

  function predictLikelyRejected(item, { beforeMediaCount = 0, maxAttachments = 5, afterErrors = [] } = {}) {
    if (!item) return false;
    const errorJoined = afterErrors.join('\n');
    if (item.isDirectory) {
      return /folders cannot be attached|could not attach folder/i.test(errorJoined);
    }
    if (beforeMediaCount >= maxAttachments && /maximum number of attachments/i.test(errorJoined)) {
      return true;
    }

    const size = Number(item.size) || 0;
    const mime = getBaseMime(item.type);
    const ext = getExtension(item.name);

    if (mime === 'application/pdf' || ext === 'pdf') return size > SIZE_LIMITS.PDF_BYTES;
    if (DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)) return size > SIZE_LIMITS.DOCUMENT_BYTES;
    if (ZIP_MIMES.has(mime) || ext === 'zip') return size > SIZE_LIMITS.ZIP_BYTES;
    if (TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)) return size > SIZE_LIMITS.TEXT_BYTES;
    if (AUDIO_MIMES.has(mime) || mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return size > SIZE_LIMITS.AUDIO_BYTES;
    if (INLINE_IMAGE_MIMES.has(mime)) return false;

    return size > SIZE_LIMITS.GENERAL_BYTES;
  }

  function hasBlockingAttachmentError(errors = []) {
    return errors.some(msg => /total media size exceeds|videos must be at least 1 second long/i.test(String(msg)));
  }

  function buildDeltaCounts(beforeList = [], afterList = []) {
    const beforeMap = new Map();
    for (const key of beforeList) {
      if (!key) continue;
      beforeMap.set(key, (beforeMap.get(key) || 0) + 1);
    }
    const deltaMap = new Map();
    for (const key of afterList) {
      if (!key) continue;
      const prev = beforeMap.get(key) || 0;
      if (prev > 0) {
        beforeMap.set(key, prev - 1);
      } else {
        deltaMap.set(key, (deltaMap.get(key) || 0) + 1);
      }
    }
    return deltaMap;
  }

  function consumeKey(map, key) {
    if (!key) return false;
    const count = map.get(key) || 0;
    if (count <= 0) return false;
    map.set(key, count - 1);
    return true;
  }

  function diffAcceptedItems(droppedItems = [], beforeSnap = {}, afterSnap = {}) {
    const beforeMentionPaths = (beforeSnap.mentionPaths || []).map(normalizeAbsolutePath).filter(Boolean);
    const afterMentionPaths = (afterSnap.mentionPaths || []).map(normalizeAbsolutePath).filter(Boolean);
    const deltaMentionPaths = buildDeltaCounts(beforeMentionPaths, afterMentionPaths);

    const beforeMentionTexts = (beforeSnap.mentionTexts || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
    const afterMentionTexts = (afterSnap.mentionTexts || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
    const deltaMentionTexts = buildDeltaCounts(beforeMentionTexts, afterMentionTexts);

    const beforeMediaNames = (beforeSnap.mediaNames || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
    const afterMediaNames = (afterSnap.mediaNames || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
    const deltaMediaNames = buildDeltaCounts(beforeMediaNames, afterMediaNames);

    const beforeCount = Number.isFinite(beforeSnap.mediaCount) ? beforeSnap.mediaCount : beforeMediaNames.length;
    const afterCount = Number.isFinite(afterSnap.mediaCount) ? afterSnap.mediaCount : afterMediaNames.length;
    let unmatchedMediaDelta = Math.max(0, afterCount - beforeCount);

    const beforeHadBlocking = hasBlockingAttachmentError(beforeSnap.errors || []);
    const afterHasBlocking = hasBlockingAttachmentError(afterSnap.errors || []);
    const blockingErrorActive = afterHasBlocking && (!beforeHadBlocking || unmatchedMediaDelta > 0);

    const accepted = new Set();
    const pendingAfterMentions = [];

    for (const item of droppedItems) {
      const normPath = normalizeAbsolutePath(item.absPath);
      if (consumeKey(deltaMentionPaths, normPath)) {
        accepted.add(item.absPath);
        continue;
      }
      const baseName = String(item.name || '').trim().toLowerCase();
      if (baseName && (consumeKey(deltaMentionTexts, `@${baseName}`) || consumeKey(deltaMentionTexts, baseName))) {
        accepted.add(item.absPath);
        continue;
      }
      pendingAfterMentions.push(item);
    }

    const unresolved = [];
    const stillUnmatchedForFallback = [];

    for (const item of pendingAfterMentions) {
      if (blockingErrorActive) {
        unresolved.push(item);
        continue;
      }
      const rawName = String(item.name || '').trim().toLowerCase();
      const sanitized = sanitizeDisplayName(item.name || '').toLowerCase();
      const zipName = item.isDirectory && rawName ? `${rawName}.zip` : '';

      if (
        consumeKey(deltaMediaNames, rawName)
        || (sanitized && sanitized !== rawName && consumeKey(deltaMediaNames, sanitized))
        || (zipName && consumeKey(deltaMediaNames, zipName))
      ) {
        accepted.add(item.absPath);
        if (unmatchedMediaDelta > 0) unmatchedMediaDelta -= 1;
      } else {
        stillUnmatchedForFallback.push(item);
      }
    }

    for (const item of stillUnmatchedForFallback) {
      const likelyRejected = predictLikelyRejected(item, {
        beforeMediaCount: beforeCount,
        afterErrors: afterSnap.errors || [],
      });
      if (!blockingErrorActive && unmatchedMediaDelta > 0 && !likelyRejected) {
        accepted.add(item.absPath);
        unmatchedMediaDelta -= 1;
      } else {
        unresolved.push(item);
      }
    }

    return { accepted, unresolved, blockingErrorActive };
  }

  function hasLocalPathApi() {
    return typeof window.electronNative?.getPathForFile === 'function';
  }

  function resolveLocalPath(file) {
    if (!file) return '';
    let resolved = '';
    try {
      if (typeof window.electronNative?.getPathForFile === 'function') {
        resolved = window.electronNative.getPathForFile(file) || '';
      }
    } catch {}
    if (!resolved && typeof file.path === 'string') {
      resolved = file.path;
    }
    const clean = typeof resolved === 'string' ? resolved.replace(/[\r\n\0]+/g, '') : '';
    return isAbsoluteLocalPath(clean) ? clean : '';
  }

  function hasDataTransferType(dt, typeName) {
    if (!dt?.types) return false;
    const target = typeName.toLowerCase();
    return Array.from(dt.types).some(t => String(t).toLowerCase() === target);
  }

  function extractDroppedLocalItems(dt) {
    if (!dt) return [];
    if (hasDataTransferType(dt, MIME_CIDER)) return [];

    const byNormPath = new Map();
    const register = (file, isDirectory = false) => {
      if (!file) return;
      const absPath = resolveLocalPath(file);
      if (!absPath) return;
      const norm = normalizeAbsolutePath(absPath);
      if (!norm) return;
      const existing = byNormPath.get(norm);
      if (existing) {
        if (isDirectory) existing.isDirectory = true;
        return;
      }
      const fallbackName = norm === '/' ? '/' : norm.slice(norm.lastIndexOf('/') + 1);
      byNormPath.set(norm, {
        absPath,
        name: file.name || fallbackName,
        size: Number(file.size) || 0,
        type: String(file.type || ''),
        isDirectory: Boolean(isDirectory),
      });
    };

    const items = Array.from(dt.items || []);
    for (const item of items) {
      if (item.kind !== 'file') continue;
      let isDirectory = false;
      try {
        isDirectory = Boolean(item.webkitGetAsEntry?.()?.isDirectory);
      } catch {}
      let file = null;
      try {
        file = item.getAsFile?.() || null;
      } catch {}
      if (file) register(file, isDirectory);
    }

    const files = Array.from(dt.files || []);
    for (const file of files) {
      register(file, false);
    }

    return Array.from(byNormPath.values());
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isPointInsideRect(x, y, rect) {
    return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function isCardCoveredByDialog(card, x, y) {
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
    for (const dialog of dialogs) {
      if (dialog.contains(card)) continue;
      if (!isElementVisible(dialog)) continue;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (isPointInsideRect(x, y, dialog.getBoundingClientRect())) return true;
      } else {
        return true;
      }
    }
    return false;
  }

  function currentFiber(element) {
    if (!element) return null;
    const key = Object.keys(element).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && element[key];
    if (!fiber) return null;
    let root = fiber;
    for (let i = 0; root.return && i < 600; i++) root = root.return;
    if (root.stateNode?.current && root.stateNode.current !== root && fiber.alternate) fiber = fiber.alternate;
    return fiber;
  }

  function findComposerImperative(card) {
    let fiber = currentFiber(card);
    for (let i = 0; fiber && i < 24; i++, fiber = fiber.return) {
      const refVal = fiber.ref?.current;
      if (refVal && typeof refVal === 'object' && typeof refVal.getMediaAttachments === 'function') {
        return refVal;
      }
      const altVal = fiber.alternate?.ref?.current;
      if (altVal && typeof altVal === 'object' && typeof altVal.getMediaAttachments === 'function') {
        return altVal;
      }
    }
    return null;
  }

  function getVisibleComposerCards() {
    const cards = [];
    for (const card of document.querySelectorAll('.surface-composer-card')) {
      if (!isElementVisible(card)) continue;
      const editable = card.querySelector('[contenteditable="true"]');
      if (!editable || !editable.isConnected) continue;
      const editor = editable.__lexicalEditor || null;
      if (editor && typeof editor.isEditable === 'function' && !editor.isEditable()) continue;
      cards.push({ card, editable, editor });
    }
    return cards;
  }

  function buildComposerContext(entry) {
    const imperative = findComposerImperative(entry.card);
    const editor = entry.editor || imperative?.lexicalRef?.current || entry.editable.__lexicalEditor || null;
    const inputBox = entry.card.closest('[data-testid="agent-input-box"]')
      || imperative?.floatingContentRef?.current?.parentElement
      || entry.card.parentElement;
    return {
      card: entry.card,
      editable: entry.editable,
      editor,
      imperative,
      inputBox,
    };
  }

  function findTargetComposer(event, { requireInsideCard = false } = {}) {
    const targetEl = event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;

    const cards = getVisibleComposerCards();
    if (!cards.length) return null;

    // 1. Direct drop inside a composer card.
    const directCard = targetEl?.closest?.('.surface-composer-card') || null;
    if (directCard) {
      const found = cards.find(c => c.card === directCard);
      return found ? buildComposerContext(found) : null;
    }

    // 2. Coordinate hit on a composer card (handles overlay shields).
    if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      const coordMatches = cards.filter(c =>
        isPointInsideRect(event.clientX, event.clientY, c.card.getBoundingClientRect())
        && !isCardCoveredByDialog(c.card, event.clientX, event.clientY));
      if (coordMatches.length > 0) {
        coordMatches.sort((a, b) => {
          const ra = a.card.getBoundingClientRect();
          const rb = b.card.getBoundingClientRect();
          return (ra.width * ra.height) - (rb.width * rb.height);
        });
        return buildComposerContext(coordMatches[0]);
      }
    }

    if (requireInsideCard) return null;

    // Do not hijack drops aimed at unrelated inputs or modal dialogs without a composer.
    if (targetEl?.closest?.('input, textarea, [contenteditable="true"]')) return null;
    const targetDialog = targetEl?.closest?.('[role="dialog"], [role="alertdialog"]') || null;
    if (targetDialog) {
      const inDialog = cards.filter(c => targetDialog.contains(c.card));
      return inDialog.length === 1 ? buildComposerContext(inDialog[0]) : null;
    }

    // 3. Match Antigravity's native [data-media-drop-scope] pane routing.
    const targetScope = targetEl?.closest?.('[data-media-drop-scope]') || null;
    if (targetScope) {
      const scoped = cards.filter(c => c.card.closest('[data-media-drop-scope]') === targetScope);
      if (scoped.length === 1) return buildComposerContext(scoped[0]);
      if (scoped.length > 1) return buildComposerContext(scoped[0]);
      return null;
    }

    // 4. Fallback when dropping outside a scope on a single-composer page.
    const unscoped = cards.filter(c =>
      !c.card.closest('[data-media-drop-scope]')
      && !isCardCoveredByDialog(c.card, event.clientX, event.clientY));
    if (unscoped.length === 1) return buildComposerContext(unscoped[0]);

    const uncovered = cards.filter(c => !isCardCoveredByDialog(c.card, event.clientX, event.clientY));
    if (uncovered.length === 1) return buildComposerContext(uncovered[0]);

    return null;
  }

  function extractMentionInfoFromNode(node, outPaths, outTexts) {
    if (!node || typeof node !== 'object') return;
    const type = node.type;
    if (type === 'contextScopeItemMention' || type === 'beautifulMention' || node.data) {
      if (typeof node.value === 'string' && node.value.trim()) {
        outTexts.push(node.value.trim());
      } else if (typeof node.text === 'string' && node.text.trim()) {
        outTexts.push(node.text.trim());
      }
      const rawData = typeof node.data === 'string'
        ? node.data
        : typeof node.data?.data === 'string'
          ? node.data.data
          : null;
      if (rawData) {
        try {
          const parsed = JSON.parse(rawData);
          const candidates = [
            parsed?.file?.absoluteUri,
            parsed?.directory?.absoluteUri,
            parsed?.fileLineRange?.absoluteUri,
            parsed?.scopeItem?.value?.absoluteUri,
          ];
          for (const uri of candidates) {
            const p = fileUriToPath(uri);
            if (p) outPaths.push(p);
          }
        } catch {}
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        extractMentionInfoFromNode(child, outPaths, outTexts);
      }
    }
  }

  function readEditorSnapshot(ctx) {
    const mentionPaths = [];
    const mentionTexts = [];
    let plainText = '';
    try {
      const json = ctx.editor?.getEditorState?.()?.toJSON?.();
      if (json?.root) {
        extractMentionInfoFromNode(json.root, mentionPaths, mentionTexts);
      }
      ctx.editor?.read?.(() => {
        const root = ctx.editor.getEditorState()?._nodeMap?.get('root');
        if (root && typeof root.getTextContent === 'function') {
          plainText = root.getTextContent() || '';
        }
      });
    } catch {}
    if (!plainText && ctx.editable) {
      plainText = ctx.editable.textContent || '';
    }
    return { mentionPaths, mentionTexts, plainText };
  }

  function readMediaSnapshot(ctx) {
    try {
      const list = ctx.imperative?.getMediaAttachments?.();
      if (Array.isArray(list)) {
        const mediaNames = list.map(m => String(m?.description || m?.displayName || '').trim()).filter(Boolean);
        return { mediaNames, mediaCount: list.length };
      }
    } catch {}

    // DOM fallback if imperative handle is unavailable on a secondary composer.
    const tray = ctx.card.querySelector('.border-b');
    if (!tray) return { mediaNames: [], mediaCount: 0 };
    const chips = Array.from(tray.children).filter(el => el.getAttribute('role') !== 'status');
    const names = chips.map(el => (el.getAttribute('title') || el.textContent || '').trim()).filter(Boolean);
    return { mediaNames: names, mediaCount: chips.length };
  }

  function readInvalidMediaErrors(ctx) {
    const errors = [];
    const seen = new Set();
    const pushMessage = (rawText) => {
      const normalized = String(rawText || '').replace(/\s+/g, ' ').trim();
      if (!/^Invalid Media\b/i.test(normalized)) return;
      const msg = normalized.replace(/^Invalid Media\s*/i, '').trim() || 'Invalid Media';
      if (!seen.has(msg)) {
        seen.add(msg);
        errors.push(msg);
      }
    };

    // Fast path: Antigravity renders each alert card (tkd) as a direct child of floatingContentRef.
    const floating = ctx.imperative?.floatingContentRef?.current;
    if (floating && floating.isConnected) {
      for (const child of Array.from(floating.children)) {
        pushMessage(child.textContent);
      }
      if (errors.length > 0) return errors;
    }

    // DOM fallback: find the alert card wrapping each Dismiss button inside the input box.
    const root = floating?.isConnected ? floating : ctx.inputBox;
    if (!root || !root.isConnected) return errors;
    for (const btn of root.querySelectorAll('button[aria-label="Dismiss"]')) {
      let el = btn.parentElement;
      let bestCard = null;
      for (let depth = 0; el && el !== root && depth < 8; depth++, el = el.parentElement) {
        if (el.querySelector('[data-testid="agent-input-box"], .surface-composer-card')) break;
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (/^Invalid Media\b/i.test(text)) {
          bestCard = el;
          const body = text.replace(/^Invalid Media\s*/i, '').trim();
          if (body.length > 0) break;
        }
      }
      if (bestCard) pushMessage(bestCard.textContent);
    }
    return errors;
  }

  function detectZipping(ctx, droppedItems) {
    if (!droppedItems.some(item => item.isDirectory)) return false;
    const statuses = ctx.card.querySelectorAll('[role="status"]');
    if (!statuses.length) return false;
    for (const el of statuses) {
      const txt = (el.textContent || '').trim();
      if (!txt) continue;
      if (droppedItems.some(item => item.isDirectory && item.name && txt.includes(item.name))) {
        return true;
      }
      if (/zip|compress|archiving|attaching folder/i.test(txt)) return true;
    }
    return false;
  }

  function captureSnapshot(ctx, droppedItems = []) {
    const media = readMediaSnapshot(ctx);
    const ed = readEditorSnapshot(ctx);
    const errors = readInvalidMediaErrors(ctx);
    const isZipping = detectZipping(ctx, droppedItems);
    return {
      mediaNames: media.mediaNames,
      mediaCount: media.mediaCount,
      mentionPaths: ed.mentionPaths,
      mentionTexts: ed.mentionTexts,
      plainText: ed.plainText,
      errors,
      isZipping,
    };
  }

  function isQuotedAbsolutePathLine(text) {
    const trimmed = String(text || '').trim();
    return /^"\/.+"$/.test(trimmed)
      || /^'\/.+'$/.test(trimmed)
      || /^"[a-zA-Z]:[\\/].+"$/.test(trimmed)
      || /^'[a-zA-Z]:[\\/].+'$/.test(trimmed);
  }

  function insertLinesViaLexicalNodes(editor, lines) {
    if (!editor || typeof editor.update !== 'function') return false;
    let succeeded = false;
    try {
      editor.update(() => {
        const nodeMap = editor._pendingEditorState?._nodeMap || editor.getEditorState?.()?._nodeMap;
        const root = nodeMap?.get?.('root');
        const ParaKlass = editor._nodes?.get?.('paragraph')?.klass;
        const TextKlass = editor._nodes?.get?.('text')?.klass;
        if (!root || typeof ParaKlass?.importJSON !== 'function' || typeof TextKlass?.importJSON !== 'function') {
          return;
        }

        const makeText = (text) => TextKlass.importJSON({
          type: 'text',
          version: 1,
          text,
          format: 0,
          style: '',
          mode: 'normal',
          detail: 0,
        });

        const makeParagraph = (text = '') => {
          const p = ParaKlass.importJSON({
            type: 'paragraph',
            version: 1,
            format: '',
            indent: 0,
            direction: null,
            children: [],
          });
          if (text) p.append(makeText(text));
          return p;
        };

        const isBlankParagraph = (node) => {
          if (!node || node.getType?.() !== 'paragraph') return false;
          const kids = node.getChildren?.() || [];
          if (kids.length === 0) return true;
          return kids.every(k => {
            const t = k.getType?.();
            if (t === 'linebreak' || t === 'ghost-text') return true;
            if (t === 'text') return !/\S/.test(k.getTextContent?.() || '');
            return false;
          });
        };

        const children = root.getChildren?.() || [];
        const wasCompletelyEmpty = children.length === 0 || children.every(isBlankParagraph);

        if (wasCompletelyEmpty) {
          for (const child of children) child.remove();
          for (const line of lines) root.append(makeParagraph(line));
          const trailingBlank = makeParagraph('');
          root.append(trailingBlank);
          trailingBlank.selectStart?.();
          succeeded = true;
          return;
        }

        const last = children[children.length - 1];
        if (isBlankParagraph(last)) {
          for (const child of (last.getChildren?.() || [])) child.remove();
          last.append(makeText(lines[0]));
          let lastInserted = last;
          for (let i = 1; i < lines.length; i++) {
            lastInserted = makeParagraph(lines[i]);
            root.append(lastInserted);
          }
          const priorNonEmpty = children.slice(0, -1).filter(n => !isBlankParagraph(n));
          const onlyQuotedPathsSoFar = priorNonEmpty.length > 0
            && priorNonEmpty.every(n => isQuotedAbsolutePathLine(n.getTextContent?.() || ''));
          if (onlyQuotedPathsSoFar) {
            const trailingBlank = makeParagraph('');
            root.append(trailingBlank);
            trailingBlank.selectStart?.();
          } else {
            lastInserted.selectEnd?.();
          }
          succeeded = true;
          return;
        }

        let lastInserted = null;
        for (const line of lines) {
          lastInserted = makeParagraph(line);
          root.append(lastInserted);
        }
        lastInserted?.selectEnd?.();
        succeeded = true;
      }, { discrete: true });
    } catch {
      return false;
    }
    return succeeded;
  }

  function insertLinesViaPasteFallback(ctx, lines) {
    const editable = ctx.editable;
    if (!editable || !editable.isConnected) return false;
    const currentText = (editable.textContent || '').trim();
    const payload = currentText ? `\n${lines.join('\n')}` : `${lines.join('\n')}\n`;
    try {
      editable.focus({ preventScroll: true });
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(editable);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      }
      const dt = new DataTransfer();
      dt.setData('text/plain', payload);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      editable.dispatchEvent(pasteEvent);
      return true;
    } catch {
      return false;
    }
  }

  function appendPathsToComposer(ctx, rawPaths) {
    if (!ctx?.card?.isConnected || !ctx?.editable?.isConnected) return 0;
    const lines = rawPaths.map(formatQuotedPath).filter(Boolean);
    if (!lines.length) return 0;

    let ok = insertLinesViaLexicalNodes(ctx.editor, lines);
    if (!ok) {
      ok = insertLinesViaPasteFallback(ctx, lines);
    }
    if (!ok) return 0;

    try {
      if (document.activeElement !== ctx.editable) {
        ctx.editable.focus({ preventScroll: true });
      }
    } catch {}

    totalInserted += lines.length;
    lastInsertedPaths = rawPaths.slice();
    return lines.length;
  }

  function startDropTransaction(ctx, droppedItems, beforeSnap) {
    const tx = {
      ctx,
      allItems: droppedItems,
      pendingItems: droppedItems.slice(),
      acceptedPaths: new Set(),
      insertedPaths: new Set(),
      beforeSnap,
      startedAt: Date.now(),
      zippingSeen: false,
      zippingEndedAt: 0,
      timers: new Set(),
      observer: null,
      finished: false,
    };

    function cleanup() {
      if (tx.finished) return;
      tx.finished = true;
      for (const id of tx.timers) clearTimeout(id);
      tx.timers.clear();
      try { tx.observer?.disconnect(); } catch {}
      tx.observer = null;
      activeTransactions.delete(tx);
    }

    function schedule(delayMs, isFinal = false) {
      if (tx.finished || removed) return;
      const id = setTimeout(() => {
        tx.timers.delete(id);
        evaluate(isFinal);
      }, delayMs);
      tx.timers.add(id);
    }

    function hasNewInvalidMediaError(afterErrors) {
      const beforeSet = new Set(tx.beforeSnap.errors || []);
      return afterErrors.some(err => !beforeSet.has(err));
    }

    function evaluate(isFinal = false) {
      if (tx.finished || removed) return;
      if (!tx.ctx.card.isConnected || !tx.ctx.editable.isConnected) {
        cleanup();
        return;
      }

      const elapsed = Date.now() - tx.startedAt;
      const afterSnap = captureSnapshot(tx.ctx, tx.allItems);

      if (afterSnap.isZipping) {
        tx.zippingSeen = true;
        tx.zippingEndedAt = 0;
        if (elapsed < ZIP_MAX_WAIT_MS) {
          schedule(350, false);
          return;
        }
      } else if (tx.zippingSeen && !tx.zippingEndedAt) {
        tx.zippingEndedAt = Date.now();
        schedule(ZIP_AFTER_END_MS, true);
      }

      const { accepted, unresolved, blockingErrorActive } = diffAcceptedItems(
        tx.allItems,
        tx.beforeSnap,
        afterSnap,
      );

      // Keep track of items that were legitimately accepted.
      for (const p of accepted) {
        if (!tx.insertedPaths.has(p)) tx.acceptedPaths.add(p);
      }

      // If a blocking attachment error (e.g., total > 20MB / video < 1s) fired after an item
      // briefly appeared accepted, move unresolved items back into fallback consideration.
      const unresolvedSet = new Set(unresolved.map(i => i.absPath));
      if (blockingErrorActive) {
        for (const p of unresolvedSet) tx.acceptedPaths.delete(p);
      }

      tx.pendingItems = tx.allItems.filter(item =>
        !tx.insertedPaths.has(item.absPath)
        && (!tx.acceptedPaths.has(item.absPath) || (blockingErrorActive && unresolvedSet.has(item.absPath))));

      if (tx.pendingItems.length === 0) {
        // Keep a short tail window if new media attachments were added, in case a total-size /
        // video-duration Invalid Media banner mounts on a subsequent React render.
        const addedMedia = afterSnap.mediaCount > tx.beforeSnap.mediaCount;
        const hadAsyncMedia = tx.allItems.some(i => !i.isDirectory && isAsyncMediaCandidate(i));
        const minTailMs = hadAsyncMedia ? ASYNC_SETTLE_MS : (addedMedia ? 320 : 0);
        if (isFinal || elapsed >= minTailMs) {
          cleanup();
        }
        return;
      }

      const newError = hasNewInvalidMediaError(afterSnap.errors);
      const anyError = afterSnap.errors.length > 0;
      const toInsert = [];

      for (const item of tx.pendingItems) {
        if (item.isDirectory && afterSnap.isZipping && elapsed < ZIP_MAX_WAIT_MS) {
          continue;
        }

        const likelyRejected = predictLikelyRejected(item, {
          beforeMediaCount: tx.beforeSnap.mediaCount,
          afterErrors: afterSnap.errors,
        });
        const asyncCandidate = isAsyncMediaCandidate(item);

        const readyImmediate = (elapsed >= FAST_REJECT_MIN_MS && likelyRejected)
          || (blockingErrorActive && unresolvedSet.has(item.absPath))
          || (elapsed >= FAST_REJECT_MIN_MS && newError && !asyncCandidate)
          || (elapsed >= FAST_REJECT_MIN_MS && anyError && likelyRejected);

        const readyNonAsync = !asyncCandidate && !item.isDirectory && elapsed >= NON_ASYNC_SETTLE_MS;
        const readyDirAfterZip = item.isDirectory
          && (!tx.zippingSeen
            ? (elapsed >= NON_ASYNC_SETTLE_MS || (elapsed >= FAST_REJECT_MIN_MS && likelyRejected))
            : (tx.zippingEndedAt > 0 && Date.now() - tx.zippingEndedAt >= ZIP_AFTER_END_MS));
        const readyFinal = isFinal && (!afterSnap.isZipping || elapsed >= ZIP_MAX_WAIT_MS);

        if (readyImmediate || readyNonAsync || readyDirAfterZip || readyFinal) {
          toInsert.push(item);
        }
      }

      if (toInsert.length > 0) {
        const freshPaths = toInsert
          .map(i => i.absPath)
          .filter(p => !tx.insertedPaths.has(p));
        if (freshPaths.length > 0) {
          const inserted = appendPathsToComposer(tx.ctx, freshPaths);
          if (inserted > 0) {
            for (const p of freshPaths) tx.insertedPaths.add(p);
          }
        }
        tx.pendingItems = tx.pendingItems.filter(i => !tx.insertedPaths.has(i.absPath));
      }

      if (tx.pendingItems.length === 0 && (isFinal || elapsed >= ASYNC_SETTLE_MS || !tx.allItems.some(isAsyncMediaCandidate))) {
        cleanup();
      } else if (isFinal && (!afterSnap.isZipping || elapsed >= ZIP_MAX_WAIT_MS)) {
        cleanup();
      }
    }

    // Observe the composer/floating error area so we react immediately when native UI settles.
    const observeRoot = tx.ctx.inputBox || tx.ctx.card;
    if (observeRoot && typeof MutationObserver === 'function') {
      let debounceId = 0;
      tx.observer = new MutationObserver(() => {
        if (tx.finished || removed) return;
        clearTimeout(debounceId);
        debounceId = setTimeout(() => {
          tx.timers.delete(debounceId);
          evaluate(false);
        }, 60);
        tx.timers.add(debounceId);
      });
      try {
        tx.observer.observe(observeRoot, { childList: true, subtree: true, characterData: true });
      } catch {}
    }

    activeTransactions.add(tx);
    CHECK_POINTS_MS.forEach((ms, idx) => {
      schedule(ms, idx === CHECK_POINTS_MS.length - 1);
    });
  }

  function onDragOverBubble(event) {
    if (removed || !state.supported) return;
    if (event.defaultPrevented) return;
    if (!hasLocalPathApi()) return;
    const dt = event.dataTransfer;
    if (!dt || hasDataTransferType(dt, MIME_CIDER) || !hasDataTransferType(dt, 'Files')) return;

    // Only allow dropping unsupported file types onto an actual composer card if native ignored dragover.
    const ctx = findTargetComposer(event, { requireInsideCard: true });
    if (!ctx) return;
    if (ctx.imperative && typeof ctx.imperative.agentCanReadLocalPaths === 'function' && !ctx.imperative.agentCanReadLocalPaths()) {
      return;
    }

    event.preventDefault();
    try { dt.dropEffect = 'copy'; } catch {}
  }

  function onDropCapture(event) {
    if (removed || !state.supported) return;
    if (!hasLocalPathApi()) return;
    const dt = event.dataTransfer;
    if (!dt) return;

    const droppedItems = extractDroppedLocalItems(dt);
    if (!droppedItems.length) return;

    const ctx = findTargetComposer(event, { requireInsideCard: false });
    if (!ctx) return;
    if (ctx.imperative && typeof ctx.imperative.agentCanReadLocalPaths === 'function' && !ctx.imperative.agentCanReadLocalPaths()) {
      return;
    }

    totalDropsObserved += 1;
    const beforeSnap = captureSnapshot(ctx, droppedItems);
    startDropTransaction(ctx, droppedItems, beforeSnap);
  }

  window.addEventListener('dragover', onDragOverBubble, false);
  window.addEventListener('drop', onDropCapture, true);

  window[KEY] = {
    version: VERSION,
    inspect() {
      return {
        version: VERSION,
        supported: Boolean(state.supported),
        hasLocalPathApi: hasLocalPathApi(),
        composerCards: document.querySelectorAll('.surface-composer-card').length,
        activeTransactions: activeTransactions.size,
        totalDropsObserved,
        totalInserted,
        lastInsertedPaths: lastInsertedPaths.slice(),
      };
    },
    update(next) {
      if (next && typeof next === 'object') state = next;
    },
    remove() {
      removed = true;
      for (const tx of Array.from(activeTransactions)) {
        for (const id of tx.timers) clearTimeout(id);
        tx.timers.clear();
        try { tx.observer?.disconnect(); } catch {}
        tx.finished = true;
      }
      activeTransactions.clear();
      window.removeEventListener('dragover', onDragOverBubble, false);
      window.removeEventListener('drop', onDropCapture, true);
      delete window[KEY];
    },
  };
})();
