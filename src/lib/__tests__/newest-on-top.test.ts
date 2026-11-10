// @ts-expect-error - bun:test is provided by the bun test runtime
import { describe, expect, it } from "bun:test";
import {
  sortByCreatedAtDesc,
  insertOnTopAndSortDesc,
  applyRealtimeUpdateAndSort,
} from "@/lib/sort-registrations";

// Integration test: newest registration must stay on top of every list view,
// including after activity/updates on an older record.
type Row = {
  id: string;
  created_at: string;
  full_name?: string;
  admin_activity_at?: string;
};

describe("newest-on-top invariant", () => {
  const older: Row = { id: "old", created_at: "2026-09-10T10:00:00Z", full_name: "Older" };
  const newer: Row = { id: "new", created_at: "2026-09-14T12:00:00Z", full_name: "Newer" };
  const newest: Row = { id: "newest", created_at: "2026-09-14T13:00:00Z", full_name: "Newest" };

  it("main list sorts newest first", () => {
    const list = sortByCreatedAtDesc<Row>([older, newer, newest]);
    expect(list[0]!.id).toBe("newest");
    expect(list[list.length - 1]!.id).toBe("old");
  });

  it("activity on an older record LIFTS it to the top (last-activity ordering)", () => {
    const list = sortByCreatedAtDesc<Row>([older, newer, newest]);
    const updated = applyRealtimeUpdateAndSort<Row & { updated_at?: string; admin_activity_at?: string }>(list, {
      ...older,
      updated_at: "2026-09-14T14:00:00Z",
      admin_activity_at: "2026-09-14T14:00:00Z",
      full_name: "Older (edited)",
    });
    // Latest activity wins — the touched older row jumps above.
    expect(updated[0]!.id).toBe("old");
    expect(updated[1]!.id).toBe("newest");
    expect(updated[2]!.id).toBe("new");
  });

  it("Realtime INSERT of a newer row jumps to the top", () => {
    const list = sortByCreatedAtDesc<Row>([older, newer]);
    const brandNew: Row = { id: "brandnew", created_at: "2026-09-14T15:00:00Z" };
    const { list: after, onTop } = insertOnTopAndSortDesc<Row>(list, brandNew);
    expect(onTop).toBe(true);
    expect(after[0]!.id).toBe("brandnew");
  });

  it("Realtime INSERT of an older row stays below newer rows", () => {
    const list = sortByCreatedAtDesc<Row>([newer, newest]);
    const late: Row = { id: "late-old", created_at: "2026-09-01T00:00:00Z" };
    const { list: after } = insertOnTopAndSortDesc<Row>(list, late);
    expect(after[0]!.id).toBe("newest");
    expect(after[after.length - 1]!.id).toBe("late-old");
  });
});
