const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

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

export function fields(bytes = new Uint8Array()) {
  const out = new Map();
  const c = { i: 0 };
  while (c.i < bytes.length) {
    const tag = Number(readVarint(bytes, c));
    const field = tag >>> 3;
    const wire = tag & 7;
    let value;
    if (wire === 0) {
      value = readVarint(bytes, c);
    } else if (wire === 2 || wire === 1 || wire === 5) {
      const size = wire === 2 ? Number(readVarint(bytes, c)) : wire === 1 ? 8 : 4;
      if (!Number.isSafeInteger(size) || size < 0 || c.i + size > bytes.length) {
        throw new Error('Invalid protobuf length');
      }
      value = bytes.subarray(c.i, c.i + size);
      c.i += size;
    } else {
      throw new Error('Unsupported protobuf wire type');
    }
    const previous = out.get(field);
    if (previous) previous.push(value);
    else out.set(field, [value]);
  }
  return out;
}

export function decodeUtf8(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return '';
  return utf8Decoder.decode(bytes);
}

function safeFields(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return null;
  try {
    return fields(bytes);
  } catch {
    return null;
  }
}

/**
 * Extract readable user input or visible assistant reply text from a step_payload blob.
 * - step_type 14 (user turn): field 19 -> subfield 2 (primary text) or subfield 3 -> subfield 1 (fallback parts).
 * - step_type 15 (planner response): field 20 -> subfield 1 or 8 (visible reply text; ignores pure tool-call steps).
 */
export function extractStepText(stepType, payload) {
  if (!(payload instanceof Uint8Array) || !payload.length) return '';
  const top = safeFields(payload);
  if (!top) return '';

  if (stepType === 14) {
    const container = top.get(19)?.[0];
    const sub = safeFields(container);
    if (!sub) return '';

    const direct = sub.get(2)?.[0];
    if (direct instanceof Uint8Array && direct.length) {
      const text = decodeUtf8(direct).trim();
      if (text) return text;
    }

    const parts = [];
    for (const item of sub.get(3) || []) {
      const itemFields = safeFields(item);
      const partBytes = itemFields?.get(1)?.[0];
      if (partBytes instanceof Uint8Array && partBytes.length) {
        const text = decodeUtf8(partBytes).trim();
        if (text) parts.push(text);
      }
    }
    return parts.join('\n').trim();
  }

  if (stepType === 15) {
    const container = top.get(20)?.[0];
    const sub = safeFields(container);
    if (!sub) return '';

    const primary = sub.get(1)?.[0];
    if (primary instanceof Uint8Array && primary.length) {
      const text = decodeUtf8(primary).trim();
      if (text) return text;
    }

    const secondary = sub.get(8)?.[0];
    if (secondary instanceof Uint8Array && secondary.length) {
      const text = decodeUtf8(secondary).trim();
      if (text) return text;
    }
  }

  return '';
}
