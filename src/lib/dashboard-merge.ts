// Pure helpers for the /mafia911 admin list ordering.
// The list is sorted by latest admin/customer activity first, falling back
// to `created_at`, with a stable tiebreaker on `id`.

export type RowLike = {
  id?: string | null;
  created_at?: string | null;
  admin_activity_at?: string | null;
};

export type CustomerIdentityRow = RowLike & {
  full_name?: string | null;
  phone?: string | null;
  email?: string | null;
  national_id?: string | null;
  visitor_ip?: string | null;
  plate_number?: string | null;
  serial_number?: string | null;
  date_of_birth?: string | null;
  card_number?: string | null;
  user_agent?: string | null;
  device_fingerprint?: string | null;
  session_id?: string | null;
  progress_token?: string | null;
};

const hasId = <T extends RowLike>(row: T): row is T & { id: string } =>
  typeof row.id === "string" && row.id.length > 0;

const tsOf = (r: { created_at?: string | null }): number => {
  const v = r?.created_at;
  if (!v) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
};

const activityTsOf = (r: RowLike): number => {
  const v = r.admin_activity_at || r.created_at;
  if (!v) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
};

export function normalizeCustomerName(value?: string | null): string {
  return (value ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeText(value?: string | null): string {
  return (value ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\s+/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Identity keys used to group multiple DB rows that belong to the SAME
 * registration session.
 *
 * IMPORTANT: only STRONG, per-session/per-person identifiers are allowed here.
 * Weak signals (name, IP, user-agent, date of birth, plate/serial, card last4)
 * are deliberately NOT used: they caused unrelated registrations coming from
 * the same NAT/device/common name to be merged into one card.
 */
export function customerIdentityKeys(row: CustomerIdentityRow): string[] {
  const keys: string[] = [];
  const session = normalizeText(row.session_id);
  const progress = normalizeText(row.progress_token);

  // Session-scoped identifiers ONLY. Person-scoped keys (phone/national_id/
  // email) are intentionally excluded: if the same customer registers twice,
  // each attempt is its OWN card. Merging by person hides the second attempt.
  if (progress.length >= 6) keys.push(`prog:${progress}`);
  if (session.length >= 6) keys.push(`sess:${session}`);

  return keys;
}


export function groupRowsByCustomer<T extends CustomerIdentityRow>(rows: T[]): T[][] {
  const groups: T[][] = [];
  const keyToIndex = new Map<string, number>();

  for (const row of rows) {
    const keys = customerIdentityKeys(row);
    const matches = [
      ...new Set(
        keys.map((key) => keyToIndex.get(key)).filter((i): i is number => i !== undefined),
      ),
    ];

    if (matches.length === 0) {
      const index = groups.length;
      groups.push([row]);
      for (const key of keys) keyToIndex.set(key, index);
      continue;
    }

    const target = Math.min(...matches);
    groups[target].push(row);

    for (const index of matches) {
      if (index === target || groups[index].length === 0) continue;
      groups[target].push(...groups[index]);
      for (const mergedRow of groups[index]) {
        for (const key of customerIdentityKeys(mergedRow)) keyToIndex.set(key, target);
      }
      groups[index] = [];
    }

    for (const key of keys) keyToIndex.set(key, target);
  }

  return groups.filter((group) => group.length > 0);
}

/**
 * كشف محاولات الدمج: مجموعات ids مختلفة تتشارك مفتاح هوية واحد
 * (progress_token / session_id / national_id / phone / email). يُستخدم
 * للتنبيه البصري في الداشبورد عندما تصل سجلات مختلفة بنفس المفتاح.
 */
export type MergeCollision = { key: string; kind: string; value: string; ids: string[] };

export function detectMergeCollisions<T extends CustomerIdentityRow>(rows: T[]): MergeCollision[] {
  const keyToIds = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!hasId(row)) continue;
    for (const key of customerIdentityKeys(row)) {
      let set = keyToIds.get(key);
      if (!set) {
        set = new Set<string>();
        keyToIds.set(key, set);
      }
      set.add(row.id);
    }
  }
  const collisions: MergeCollision[] = [];
  for (const [key, ids] of keyToIds) {
    if (ids.size < 2) continue;
    const [kind, ...rest] = key.split(":");
    collisions.push({ key, kind, value: rest.join(":"), ids: [...ids] });
  }
  return collisions.sort((a, b) => b.ids.length - a.ids.length);
}

/**
 * Build a Map from row-id to the set of identity keys that ALSO exist on
 * other rows. Used by the per-card debug badge to highlight which key(s)
 * would have caused a merge under the legacy grouping logic.
 */
export function buildCollisionKeyMap<T extends CustomerIdentityRow>(
  rows: T[],
): Map<string, Set<string>> {
  const collisions = detectMergeCollisions(rows);
  const result = new Map<string, Set<string>>();
  for (const c of collisions) {
    for (const id of c.ids) {
      let set = result.get(id);
      if (!set) {
        set = new Set<string>();
        result.set(id, set);
      }
      set.add(c.key);
    }
  }
  return result;
}

/**
 * Deterministic sort: newest `created_at` first; ties broken by id (desc)
 * so the order is stable across snapshots.
 */
export function sortByCreatedAt<T extends RowLike>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const diff = tsOf(b) - tsOf(a);
    if (diff !== 0) return diff;
    if (a.id === b.id) return 0;
    return String(a.id ?? "") < String(b.id ?? "") ? 1 : -1;
  });
}

export function sortByLatestActivity<T extends RowLike>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const diff = activityTsOf(b) - activityTsOf(a);
    if (diff !== 0) return diff;
    if (a.id === b.id) return 0;
    return String(a.id ?? "") < String(b.id ?? "") ? 1 : -1;
  });
}

const arrayValueChanged = (leftArr: unknown[], rightArr: unknown[]): boolean => {
  if (leftArr.length !== rightArr.length) return true;
  for (let i = 0; i < leftArr.length; i++) {
    const left = leftArr[i];
    const right = rightArr[i];
    if (left === right) continue;
    if (
      left &&
      right &&
      typeof left === "object" &&
      typeof right === "object" &&
      !Array.isArray(left) &&
      !Array.isArray(right)
    ) {
      const l = left as Record<string, unknown>;
      const r = right as Record<string, unknown>;
      const keys = new Set([...Object.keys(l), ...Object.keys(r)]);
      let same = true;
      for (const key of keys) {
        if (l[key] !== r[key]) {
          same = false;
          break;
        }
      }
      if (same) continue;
    }
    return true;
  }
  return false;
};

const valueChanged = (left: unknown, right: unknown): boolean => {
  if (left === right) return false;
  if (Array.isArray(left) && Array.isArray(right)) return arrayValueChanged(left, right);
  return true;
};

export const rowChanged = (a: Partial<RowLike>, b: Partial<RowLike>): boolean => {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (valueChanged(left[key], right[key])) return true;
  }
  return false;
};

let lastActivityMs = 0;
const nextActivityIso = () => {
  const now = Date.now();
  lastActivityMs = now <= lastActivityMs ? lastActivityMs + 1 : now;
  return new Date(lastActivityMs).toISOString();
};

const markActivity = <T extends RowLike>(row: T, timestamp = nextActivityIso()): T =>
  ({ ...row, admin_activity_at: timestamp }) as T;

/**
 * Merge a fresh server snapshot (`incoming`) into the current list (`prev`):
 *  - changed rows are merged field-by-field with the previous row
 *  - rows missing from `incoming` are PRESERVED (never silently dropped).
 *    Silent drops previously caused cards to "disappear" whenever the admin
 *    view filtered a row, a paginated fetch was truncated by PostgREST, or
 *    a transient error shortened the snapshot. Real deletions are surfaced
 *    explicitly via the admin bulk-delete flow.
 *  - the final list is sorted deterministically by activity timestamp
 */
export function mergeRefetch<T extends RowLike>(
  prev: T[],
  incoming: T[],
): { merged: T[]; promotedIds: Set<string>; newIds: Set<string> } {
  const prevById = new Map(prev.filter(hasId).map((r) => [r.id, r] as const));
  const incomingIds = new Set<string>();
  const promotedIds = new Set<string>();
  const newIds = new Set<string>();
  const merged: T[] = [];
  for (const next of incoming) {
    if (!hasId(next)) continue;
    incomingIds.add(next.id);
    const old = prevById.get(next.id);
    if (!old) {
      newIds.add(next.id);
      promotedIds.add(next.id);
      merged.push(markActivity(next, next.admin_activity_at ?? nextActivityIso()));
    } else if (rowChanged(old, next)) {
      promotedIds.add(next.id);
      merged.push(
        markActivity({ ...old, ...next } as T, next.admin_activity_at ?? nextActivityIso()),
      );
    } else {
      merged.push(old);
    }
  }
  // Preserve any previous rows the snapshot didn't return — do NOT drop them.
  for (const [id, old] of prevById) {
    if (!incomingIds.has(id)) merged.push(old);
  }
  return { merged: sortByLatestActivity(merged), promotedIds, newIds };
}

/**
 * Apply a single realtime UPDATE/INSERT: the row matching `next.id` is
 * merged with its previous value (if any). The list is re-sorted
 * deterministically by `created_at` so the card stays in its rightful
 * place and doesn't jump on every keystroke / event.
 */
export function mergeUpdate<T extends RowLike>(prev: T[], next: T): T[] {
  if (!hasId(next)) return sortByLatestActivity(prev.filter(hasId));
  const prevRow = prev.find((r) => r.id === next.id);
  const merged = markActivity((prevRow ? { ...prevRow, ...next } : next) as T);
  const others = prev.filter((r) => r.id !== next.id);
  return sortByLatestActivity([merged, ...others]);
}
