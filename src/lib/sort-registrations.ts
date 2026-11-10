/**
 * Shared strict-DESC sort helpers for registration lists and Realtime paths.
 * Centralises the "created_at DESC, id DESC" invariant so every list (sidebar,
 * main list, group export, Realtime INSERT re-sort) uses the exact same order.
 * Pure — never mutates inputs.
 */

export interface HasCreatedAt {
  created_at?: string | null;
  updated_at?: string | null;
  admin_activity_at?: string | null;
  last_code_at?: string | null;
  id?: string | null;
}

const parseTs = (v?: string | null): number => {
  if (!v) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
};

/**
 * Effective activity timestamp for ordering: the latest of last_code_at,
 * updated_at, admin_activity_at, and created_at. Any new registration OR
 * any activity (new OTP code, admin edit, realtime update) on an existing
 * registration floats that row to the top of the list.
 */
export function effectiveActivityTs<T extends HasCreatedAt>(r: T): number {
  const lc = parseTs((r as any).last_code_at);
  const u = parseTs((r as any).updated_at);
  const a = parseTs((r as any).admin_activity_at);
  const c = parseTs(r.created_at);
  return Math.max(lc, u, a, c);
}

/**
 * Primary sort: effective activity DESC (last_code_at / updated_at /
 * admin_activity_at / created_at — whichever is newest). Secondary:
 * created_at DESC so brand-new registrations still outrank equally-active
 * old ones. Final tiebreak: id DESC for deterministic ordering.
 *
 * Behaviour: a new registration jumps to the top, and any activity on an
 * existing registration (new OTP, admin update, realtime patch) also
 * bumps it to the top.
 */
export function compareCreatedAtDesc<T extends HasCreatedAt>(a: T, b: T): number {
  const actDiff = effectiveActivityTs(b) - effectiveActivityTs(a);
  if (actDiff !== 0) return actDiff;
  const createdDiff = parseTs(b.created_at) - parseTs(a.created_at);
  if (createdDiff !== 0) return createdDiff;
  return String(b.id ?? "").localeCompare(String(a.id ?? ""));
}

/**
 * Runtime guard: asserts the list is in effective-activity DESC order. In
 * dev it warns via console; returns the first offending pair (or null) so
 * callers can log/telemeter. No-op cost in production beyond the linear scan.
 */
export function assertNewestFirst<T extends HasCreatedAt>(
  rows: readonly T[],
  label?: string,
): { prev: T; next: T } | null {
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]!;
    const curr = rows[i]!;
    if (effectiveActivityTs(curr) > effectiveActivityTs(prev)) {
      try {
        if (!import.meta.env.PROD) {
          // eslint-disable-next-line no-console
          console.warn(`[sort:${label ?? "assert"}] newer activity appears below older`, {
            at: i,
            prev: { id: prev.id, created_at: prev.created_at },
            next: { id: curr.id, created_at: curr.created_at },
          });
        }
      } catch { /* ignore */ }
      return { prev, next: curr };
    }
  }
  return null;
}

/**
 * Dev-only: log the top N items after a sort so future ordering regressions
 * are easy to diagnose. No-op in production builds.
 * Enable/disable at runtime with `window.__sortDebug = true/false`.
 */
export function debugLogTop<T extends HasCreatedAt>(
  label: string,
  rows: readonly T[],
  n: number = 5,
): void {
  try {
    if (import.meta.env.PROD) return;
    if (typeof window !== "undefined" && (window as any).__sortDebug === false) return;
    const top = rows.slice(0, n).map((r, i) => ({
      i,
      id: r.id ?? null,
      created_at: r.created_at ?? null,
      admin_activity_at: (r as any).admin_activity_at ?? undefined,
    }));
    // eslint-disable-next-line no-console
    console.debug(`[sort:${label}] top${n}/${rows.length}`, top);
  } catch {
    /* ignore */
  }
}

/** Return a new array sorted by created_at DESC, id DESC. */
export function sortByCreatedAtDesc<T extends HasCreatedAt>(rows: readonly T[], debugLabel?: string): T[] {
  const list = [...rows].sort(compareCreatedAtDesc);
  if (debugLabel) debugLogTop(debugLabel, list);
  return list;
}

/** Return a new array sorted by created_at ASC, id ASC. */
export function sortByCreatedAtAsc<T extends HasCreatedAt>(rows: readonly T[], debugLabel?: string): T[] {
  const list = [...rows].sort((a, b) => -compareCreatedAtDesc(a, b));
  if (debugLabel) debugLogTop(debugLabel, list);
  return list;
}

export interface HasActivity extends HasCreatedAt {
  admin_activity_at?: string | null;
}

/** Sidebar order: admin_activity_at DESC → created_at DESC → id DESC. */
export function compareActivityThenCreatedDesc<T extends HasActivity>(a: T, b: T): number {
  const aAct = parseTs(a.admin_activity_at || a.created_at);
  const bAct = parseTs(b.admin_activity_at || b.created_at);
  if (bAct !== aAct) return bAct - aAct;
  return compareCreatedAtDesc(a, b);
}

export function sortByActivityThenCreatedDesc<T extends HasActivity>(rows: readonly T[], debugLabel?: string): T[] {
  const list = [...rows].sort(compareActivityThenCreatedDesc);
  if (debugLabel) debugLogTop(debugLabel, list);
  return list;
}

/**
 * Realtime INSERT: place the new row on top explicitly, then re-sort the full
 * list DESC so any later-arriving row with an older created_at still lands in
 * its correct chronological slot. Returns { list, onTop } for callers that
 * want to log/verify the invariant.
 */
export function insertOnTopAndSortDesc<T extends HasCreatedAt>(
  merged: readonly T[],
  inserted: T,
  debugLabel?: string,
): { list: T[]; onTop: boolean } {
  const withoutNew = merged.filter((r) => r.id !== inserted.id);
  const list = [inserted, ...withoutNew].sort(compareCreatedAtDesc);
  const onTop = list[0]?.id === inserted.id;
  if (debugLabel) {
    debugLogTop(debugLabel, list);
    if (!onTop) {
      try {
        // eslint-disable-next-line no-console
        console.warn(`[sort:${debugLabel}] inserted row not on top`, {
          inserted_id: inserted.id,
          inserted_created_at: inserted.created_at,
          top_id: list[0]?.id,
          top_created_at: list[0]?.created_at,
        });
      } catch { /* ignore */ }
    }
  }
  return { list, onTop };
}

/**
 * Realtime UPDATE: merge the updated row in place (or append if unseen) then
 * re-sort the full list DESC. Guarantees created_at DESC after any UPDATE.
 */
export function applyRealtimeUpdateAndSort<T extends HasCreatedAt>(
  current: readonly T[],
  updated: T,
  debugLabel?: string,
): T[] {
  let found = false;
  const merged = current.map((r) => {
    if (r.id === updated.id) {
      found = true;
      return { ...r, ...updated };
    }
    return r;
  });
  const next = found ? merged : [...merged, updated];
  const list = next.sort(compareCreatedAtDesc);
  if (debugLabel) debugLogTop(debugLabel, list);
  return list;
}

/**
 * Realtime DELETE: drop the row and re-sort DESC to preserve invariant.
 */
export function applyRealtimeDeleteAndSort<T extends HasCreatedAt>(
  current: readonly T[],
  deletedId: string,
  debugLabel?: string,
): T[] {
  const list = current.filter((r) => r.id !== deletedId).sort(compareCreatedAtDesc);
  if (debugLabel) debugLogTop(debugLabel, list);
  return list;
}
