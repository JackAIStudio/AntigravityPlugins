const GROUPS = [
  { id: 'gemini', label: 'Gemini', prefix: 'gemini' },
  { id: 'third-party', label: 'Claude / GPT', prefix: '3p' },
];

export function parseQuotaSummary(data) {
  if (!Array.isArray(data?.response?.groups)) throw new Error('Unrecognized quota response');
  const buckets = new Map();
  for (const group of data.response.groups) {
    for (const bucket of group.buckets || []) if (bucket?.bucketId) buckets.set(bucket.bucketId, bucket);
  }
  function period(prefix, window) {
    const bucket = buckets.get(`${prefix}-${window}`);
    if (!bucket) return null;
    // remaining_fraction is a non-optional proto3 float. A known bucket with
    // its window present can omit this field when the quota is exactly zero.
    const value = bucket.remainingFraction === undefined && bucket.window === window ? 0 : bucket.remainingFraction;
    const fraction = typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
    const reset = typeof bucket.resetTime === 'string' && Number.isFinite(Date.parse(bucket.resetTime)) ? bucket.resetTime : null;
    return { remainingFraction: fraction, resetTime: reset, disabled: bucket.disabled === true };
  }
  return GROUPS.map(group => ({ id: group.id, label: group.label, weekly: period(group.prefix, 'weekly'), fiveHour: period(group.prefix, '5h') }));
}

export class QuotaCache {
  constructor(fetcher, { now = Date.now, interval = 30000 } = {}) {
    this.fetcher = fetcher; this.now = now; this.interval = interval; this.entries = new Map();
  }
  static key(hub) { return `${hub.pid}:${hub.httpPort}`; }
  read(hub) {
    const entry = this.entries.get(QuotaCache.key(hub));
    return {
      groups: entry?.groups || parseQuotaSummary({ response: { groups: [] } }),
      fetchedAt: entry?.fetchedAt || null,
      stale: Boolean(entry?.error || (entry?.fetchedAt && this.now() - entry.fetchedAt > this.interval * 3)),
      loading: !entry?.fetchedAt && !entry?.error,
      error: Boolean(entry?.error),
    };
  }
  async refresh(hub) {
    const key = QuotaCache.key(hub);
    let entry = this.entries.get(key);
    if (!entry) { entry = { attemptedAt: -Infinity, groups: null, fetchedAt: null, error: false, pending: false }; this.entries.set(key, entry); }
    if (entry.pending || this.now() - entry.attemptedAt < this.interval) return;
    entry.pending = true; entry.attemptedAt = this.now();
    try {
      entry.groups = parseQuotaSummary(await this.fetcher(hub));
      entry.fetchedAt = this.now(); entry.error = false;
    } catch (error) {
      entry.error = true;
      if ([401,403].includes(error.status)) { entry.groups = null; entry.fetchedAt = null; }
    } finally { entry.pending = false; }
  }
  retain(hubs) {
    const active = new Set(hubs.map(QuotaCache.key));
    for (const key of this.entries.keys()) if (!active.has(key)) this.entries.delete(key);
  }
}
