// Kept self-contained so the local renderer and the Node tests run the same functions.
export function createOrderModel() {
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
  // Refill only ordinary row slots. Native section headers, pinned folders,
  // counts, virtual scrolling and the Show More control keep their own items.
  function projectRows(list, getOrder) {
    const changed = new Map();
    const groups = list.groups.map(group => {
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

  return { readOrder, includeNew, move, projectRows };
}
