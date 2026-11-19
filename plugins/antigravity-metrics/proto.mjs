export function readVarint(bytes, cursor) {
  let n = 0n;
  for (let shift = 0n; shift <= 63n; shift += 7n) {
    if (cursor.i >= bytes.length) throw new Error('Truncated protobuf');
    const b = bytes[cursor.i++];
    n |= BigInt(b & 127) << shift;
    if (!(b & 128)) return n;
  }
  throw new Error('Invalid protobuf varint');
}

// Views only: large prompts are skipped, never decoded or retained.
export function fields(bytes = new Uint8Array()) {
  const out = new Map();
  const c = { i: 0 };
  while (c.i < bytes.length) {
    const tag = Number(readVarint(bytes, c));
    const field = tag >>> 3, wire = tag & 7;
    let value;
    if (wire === 0) value = readVarint(bytes, c);
    else if (wire === 2 || wire === 1 || wire === 5) {
      const size = wire === 2 ? Number(readVarint(bytes, c)) : wire === 1 ? 8 : 4;
      if (!Number.isSafeInteger(size) || size < 0 || c.i + size > bytes.length) throw new Error('Invalid protobuf length');
      value = bytes.subarray(c.i, c.i + size); c.i += size;
    } else throw new Error('Unsupported protobuf wire type');
    const previous = out.get(field);
    if (previous) previous.push(value); else out.set(field, [value]);
  }
  return out;
}
