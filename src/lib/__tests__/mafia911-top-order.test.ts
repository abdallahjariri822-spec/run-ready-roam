// @ts-expect-error bun test types not in tsconfig
import { describe, it, expect } from "bun:test";
import {
  sortByCreatedAtDesc,
  insertOnTopAndSortDesc,
  applyRealtimeUpdateAndSort,
} from "@/lib/sort-registrations";

// Integration-style check: mirrors mafia911's initial-fetch + Realtime path.
// Guarantees that after the initial load AND after a Realtime INSERT the first
// item is always the newest created_at.

interface Row { id: string; created_at: string }

describe("mafia911 top-of-list invariant", () => {
  const initial: Row[] = [
    { id: "a", created_at: "2026-09-13T10:00:00Z" },
    { id: "b", created_at: "2026-09-14T09:00:00Z" },
    { id: "c", created_at: "2026-09-12T08:00:00Z" },
  ];

  it("initial fetch: first row is the newest created_at", () => {
    const sorted = sortByCreatedAtDesc(initial);
    expect(sorted[0].id).toBe("b");
  });

  it("initial fetch merged with rows arrived early via Realtime keeps newest on top", () => {
    // Simulate INSERT that landed before initial fetch completed
    const early: Row[] = [{ id: "z", created_at: "2026-09-15T00:00:00Z" }];
    const byId = new Map<string, Row>();
    for (const r of initial) byId.set(r.id, r);
    for (const r of early) if (!byId.has(r.id)) byId.set(r.id, r);
    const merged = sortByCreatedAtDesc(Array.from(byId.values()));
    expect(merged[0].id).toBe("z");
  });

  it("Realtime INSERT of a newer row moves it to index 0", () => {
    const base = sortByCreatedAtDesc(initial);
    const incoming: Row = { id: "new", created_at: "2026-09-20T12:00:00Z" };
    const { list, onTop } = insertOnTopAndSortDesc(base, incoming);
    expect(onTop).toBe(true);
    expect(list[0].id).toBe("new");
  });

  it("Realtime INSERT of an older row still keeps newest on top", () => {
    const base = sortByCreatedAtDesc(initial);
    const incoming: Row = { id: "old", created_at: "2026-01-01T00:00:00Z" };
    const { list } = insertOnTopAndSortDesc(base, incoming);
    expect(list[0].id).toBe("b");
  });

  it("Buffered batch (INSERT + UPDATE out of order): last-activity wins — the touched old row jumps above", () => {
    let rows = sortByCreatedAtDesc(initial);
    const batchInsert: Row & { updated_at?: string } = { id: "n1", created_at: "2026-09-18T00:00:00Z" };
    // Touching old row 'a' (created 2026-09-13) with a newer activity lifts it to the top.
    const batchUpdate: Row & { updated_at?: string; admin_activity_at?: string } = {
      id: "a", created_at: "2026-09-13T10:00:00Z",
      updated_at: "2026-09-19T00:00:00Z", admin_activity_at: "2026-09-19T00:00:00Z",
    };
    const batchInsert2: Row = { id: "n2", created_at: "2026-09-17T00:00:00Z" };
    rows = insertOnTopAndSortDesc(rows, batchInsert).list;
    rows = applyRealtimeUpdateAndSort(rows, batchUpdate);
    rows = insertOnTopAndSortDesc(rows, batchInsert2).list;
    rows = sortByCreatedAtDesc(rows);
    // Effective activity DESC: a (19, updated) > n1 (18) > n2 (17) > b (14) > c (12).
    expect(rows.map((r) => r.id)).toEqual(["a", "n1", "n2", "b", "c"]);
  });
});
