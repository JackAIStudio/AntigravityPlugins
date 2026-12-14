// Kept self-contained so the local renderer and the Node tests run the same functions.
export function createOrderModel() {
  const unmanagedGroups = new Set([
    'pinned',
    'all',
    'section-coordinator',
    'section-team-agents',
    'main-section-header',
  ]);

  function resolveScope(groupId) {
    if (typeof groupId !== 'string' || !groupId) return null;
    if (groupId === 'standalone') return 'standalone';
    if (unmanagedGroups.has(groupId) || groupId.startsWith('convgroup:')) return null;
    return 'projects';
  }

  function readScopeMode(getRaw, scope) {
    if (scope !== 'standalone' && scope !== 'projects') return 'recent';
    const scoped = getRaw(`mode.${scope}`);
    if (scoped === 'manual' || scoped === 'recent') return scoped;
    const legacy = getRaw('mode');
    return legacy === 'manual' ? 'manual' : 'recent';
  }

  function readOrder(raw) {
    try {
      const value = JSON.parse(raw);
      return Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string' && id))] : [];
    } catch {
      return [];
    }
  }

  function includeNew(saved, ids) {
    const known = new Set(saved);
    const added = ids.filter(id => !known.has(id));
    return added.length ? [...added, ...saved] : saved;
  }

  function sortItems(items, saved) {
    if (!saved.length) return items;
    const remaining = new Map(items.map(item => [item.cascadeId, item]));
    const placed = [];
    for (const id of saved) {
      if (remaining.has(id)) placed.push(remaining.get(id));
      remaining.delete(id);
    }
    const sorted = [...remaining.values(), ...placed];
    return sorted.every((item, i) => item === items[i]) ? items : sorted;
  }

  // Move one ID relative to its visible neighbour. Rows outside a filter or
  // below Show More keep their relative order, including on a repeated drop.
  function move(saved, ids, dropped, moved) {
    if (!moved || !ids.includes(moved) || dropped.length < 2) return saved;
    const membership = new Set(ids);
    const pos = dropped.indexOf(moved);
    if (pos < 0 || !dropped.every(id => membership.has(id))) return saved;
    const complete = includeNew(saved, ids);
    const result = complete.filter(id => id !== moved);
    const anchor = pos ? dropped[pos - 1] : dropped[1];
    const at = result.indexOf(anchor);
    if (at < 0) return saved;
    result.splice(at + (pos ? 1 : 0), 0, moved);
    return result.length === saved.length && result.every((id, i) => id === saved[i]) ? saved : result;
  }

  // The native list supplies full groups alongside a paginated flat list.
  // Refill only ordinary row slots for enabled groups. Native section headers,
  // pinned folders, counts, virtual scrolling and Show More keep their own items.
  function projectRows(list, getOrder, isGroupEnabled = () => true) {
    const changed = new Map();
    const groups = list.groups.map(group => {
      if (!resolveScope(group.id) || !isGroupEnabled(group.id)) return group;
      const items = sortItems(group.items, getOrder(group.id));
      if (items === group.items) return group;
      changed.set(group.id, { items, next: 0 });
      return { ...group, items };
    });
    if (!changed.size) return list;
    const flatItems = list.flatItems.map(row => {
      if (row.type !== 'row' || row.folderId) return row;
      const group = changed.get(row.groupId);
      if (!group) return row;
      const id = group.items[group.next++]?.cascadeId;
      return id && id !== row.cascadeId ? { ...row, id, cascadeId: id } : row;
    });
    return { ...list, groups, flatItems };
  }

  // Compute the target slot index inside a contiguous group range using static
  // slot bounds [top, top + height) so 150ms row transitions never oscillate.
  function computeDropSlot(slots, relY) {
    if (!Array.isArray(slots) || !slots.length) return null;
    if (relY < slots[0].top) return slots[0].index;
    for (const slot of slots) {
      if (relY < slot.top + slot.height) return slot.index;
    }
    return slots[slots.length - 1].index;
  }

  // Reorder only the dragged row inside its own contiguous visible group range
  // so WJd renders the native dashed placeholder slot and smooth row shift.
  function previewDragItems(flatItems, groupId, draggedId, targetSlotIndex) {
    if (!groupId || !draggedId || !Number.isInteger(targetSlotIndex) || targetSlotIndex < 0) return flatItems;
    const rowPositions = [];
    let fromSlot = -1;
    for (let i = 0; i < flatItems.length; i++) {
      const item = flatItems[i];
      if (item.type === 'row' && !item.folderId && item.groupId === groupId) {
        if (item.cascadeId === draggedId) fromSlot = rowPositions.length;
        rowPositions.push(i);
      }
    }
    if (fromSlot < 0 || rowPositions.length < 2) return flatItems;
    const clamped = Math.max(0, Math.min(targetSlotIndex, rowPositions.length - 1));
    if (clamped === fromSlot) return flatItems;
    const rows = rowPositions.map(pos => flatItems[pos]);
    const [draggedRow] = rows.splice(fromSlot, 1);
    rows.splice(clamped, 0, draggedRow);
    const next = flatItems.slice();
    for (let i = 0; i < rowPositions.length; i++) {
      next[rowPositions[i]] = rows[i];
    }
    return next;
  }

  return {
    resolveScope,
    readScopeMode,
    readOrder,
    includeNew,
    sortItems,
    move,
    projectRows,
    computeDropSlot,
    previewDragItems,
  };
}
