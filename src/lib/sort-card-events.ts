/**
 * Strict DESC sort helpers for the merged card/timeline arrays.
 * Extracted from CardsCodesTimeline so unit tests can pin the
 * "newest first, on the merged array" invariant.
 */

export interface SortableEvent {
  ts: number;
  created_at: string;
}

/**
 * Sort merged (history + attempts) cards by ts DESC, tie-break by created_at
 * string DESC, then by source (attempts before history for identical ts).
 * Does NOT mutate input.
 */
export function sortMergedCardsDesc<T extends SortableEvent>(
  histCards: readonly T[],
  attemptEvents: readonly T[],
): T[] {
  const attemptSet = new Set<T>(attemptEvents);
  return [...histCards, ...attemptEvents].sort((a, b) => {
    if (b.ts !== a.ts) return b.ts - a.ts;
    if (a.created_at !== b.created_at) return b.created_at.localeCompare(a.created_at);
    const aAttempt = attemptSet.has(a) ? 1 : 0;
    const bAttempt = attemptSet.has(b) ? 1 : 0;
    return bAttempt - aAttempt;
  });
}

/**
 * Final timeline sort (cards + pending + OTP) — strict DESC by ts then
 * by created_at string DESC.
 */
export function sortTimelineDesc<T extends SortableEvent>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => {
    if (b.ts !== a.ts) return b.ts - a.ts;
    return b.created_at.localeCompare(a.created_at);
  });
}
