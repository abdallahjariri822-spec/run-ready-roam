// Unified live-alert kinds + TTL so the sidebar, toolbar, and card frames
// share a single source of truth. Any listener that maps an alert kind to a
// visual/audio effect MUST use liveAlertTtl() so durations never drift.

export type LiveAlertKind =
  | "new"
  | "payment"
  | "card-new"
  | "card-reentry"
  | "card-complete"
  | "updated";

export function liveAlertTtl(kind: LiveAlertKind): number {
  switch (kind) {
    case "payment":
    case "card-new":
    case "card-reentry":
    case "card-complete":
      return 12000;
    case "updated":
      return 3500;
    case "new":
    default:
      return 8000;
  }
}
