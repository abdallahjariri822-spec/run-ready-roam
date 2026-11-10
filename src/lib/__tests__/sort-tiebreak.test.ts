// @ts-expect-error - bun:test provided by bun test runtime
import { describe, expect, it } from "bun:test";
import { sortByCreatedAtDesc, assertNewestFirst, compareCreatedAtDesc } from "@/lib/sort-registrations";

type Row = { id: string; created_at: string; updated_at?: string; admin_activity_at?: string };

describe("sortByCreatedAtDesc — created_at DESC with id DESC tiebreak", () => {
  it("ties on created_at fall back to id DESC deterministically", () => {
    const ts = "2026-09-14T10:00:00.000Z";
    const rows: Row[] = [
      { id: "a", created_at: ts },
      { id: "c", created_at: ts },
      { id: "b", created_at: ts },
    ];
    const sorted = sortByCreatedAtDesc(rows);
    expect(sorted.map((r) => r.id)).toEqual(["c", "b", "a"]);
  });

  it("mixed created_at + ties: newer created_at wins, ties tiebreak by id DESC", () => {
    const rows: Row[] = [
      { id: "a1", created_at: "2026-09-14T10:00:00Z" },
      { id: "a2", created_at: "2026-09-14T10:00:00Z" },
      { id: "b",  created_at: "2026-09-14T11:00:00Z" },
      { id: "c",  created_at: "2026-09-14T09:00:00Z" },
    ];
    expect(sortByCreatedAtDesc(rows).map((r) => r.id)).toEqual(["b", "a2", "a1", "c"]);
  });

  it("updated_at / admin_activity_at on an older row DO lift it above newer rows", () => {
    const rows: Row[] = [
      { id: "old", created_at: "2026-09-10T00:00:00Z",
        updated_at: "2026-09-20T00:00:00Z", admin_activity_at: "2026-09-20T00:00:00Z" },
      { id: "new", created_at: "2026-09-15T00:00:00Z" },
    ];
    expect(sortByCreatedAtDesc(rows).map((r) => r.id)).toEqual(["old", "new"]);
    // Direct compare fn honors last-activity ordering.
    expect(compareCreatedAtDesc(rows[0]!, rows[1]!) < 0).toBe(true);
  });

  it("assertNewestFirst returns null for a valid list and reports the offending pair otherwise", () => {
    const good: Row[] = [
      { id: "b", created_at: "2026-09-14T11:00:00Z" },
      { id: "a", created_at: "2026-09-14T10:00:00Z" },
    ];
    expect(assertNewestFirst(good)).toBeNull();

    const bad: Row[] = [
      { id: "a", created_at: "2026-09-14T10:00:00Z" },
      { id: "b", created_at: "2026-09-14T11:00:00Z" },
    ];
    const offender = assertNewestFirst(bad, "unit");
    expect(offender).not.toBeNull();
    expect(offender!.next.id).toBe("b");
  });
});
