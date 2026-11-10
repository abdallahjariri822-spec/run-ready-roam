// @ts-expect-error - bun:test is provided by the bun test runtime
import { describe, it, expect } from "bun:test";
import {
  insertOnTopAndSortDesc,
  applyRealtimeUpdateAndSort,
  applyRealtimeDeleteAndSort,
  compareCreatedAtDesc,
} from "@/lib/sort-registrations";

type Row = { id: string; created_at: string; full_name?: string };

const rows: Row[] = [
  { id: "a", created_at: "2026-09-14T09:00:00.000Z", full_name: "A" },
  { id: "b", created_at: "2026-09-14T08:00:00.000Z", full_name: "B" },
  { id: "c", created_at: "2026-09-14T07:00:00.000Z", full_name: "C" },
];

const isDesc = (xs: Row[]) => xs.every((r, i) => i === 0 || compareCreatedAtDesc(xs[i - 1]!, r) <= 0);

describe("realtime sort invariants", () => {
  it("INSERT newest row lands at index 0 after full re-sort", () => {
    const fresh: Row = { id: "z", created_at: "2026-09-14T10:00:00.000Z", full_name: "Z" };
    const { list, onTop } = insertOnTopAndSortDesc(rows, fresh);
    expect(onTop).toBe(true);
    expect(list[0]!.id).toBe("z");
    expect(isDesc(list)).toBe(true);
  });

  it("INSERT with older created_at lands in correct chronological slot (not forced top)", () => {
    const older: Row = { id: "old", created_at: "2026-09-14T07:30:00.000Z" };
    const { list, onTop } = insertOnTopAndSortDesc(rows, older);
    expect(onTop).toBe(false);
    expect(list.map((r) => r.id)).toEqual(["a", "b", "old", "c"]);
    expect(isDesc(list)).toBe(true);
  });

  it("UPDATE with a newer created_at moves the row to the top", () => {
    const updated: Row = { id: "c", created_at: "2026-09-14T11:00:00.000Z", full_name: "C-new" };
    const list = applyRealtimeUpdateAndSort(rows, updated);
    expect(list[0]!.id).toBe("c");
    expect(list[0]!.full_name).toBe("C-new");
    expect(list).toHaveLength(3);
    expect(isDesc(list)).toBe(true);
  });

  it("UPDATE preserves other fields (merge, not replace) and keeps DESC", () => {
    const patch: Row = { id: "b", created_at: "2026-09-14T08:00:00.000Z" };
    const list = applyRealtimeUpdateAndSort(rows, patch);
    expect(list.find((r) => r.id === "b")!.full_name).toBe("B");
    expect(isDesc(list)).toBe(true);
  });

  it("UPDATE for an unseen id appends then sorts DESC", () => {
    const unseen: Row = { id: "new", created_at: "2026-09-14T08:30:00.000Z" };
    const list = applyRealtimeUpdateAndSort(rows, unseen);
    expect(list.map((r) => r.id)).toEqual(["a", "new", "b", "c"]);
    expect(isDesc(list)).toBe(true);
  });

  it("DELETE removes the row and keeps DESC on the rest", () => {
    const list = applyRealtimeDeleteAndSort(rows, "b");
    expect(list.map((r) => r.id)).toEqual(["a", "c"]);
    expect(isDesc(list)).toBe(true);
  });

  it("simulated burst: INSERT + UPDATE + DELETE in sequence maintain DESC", () => {
    let list: Row[] = [...rows];
    list = insertOnTopAndSortDesc(list, { id: "z", created_at: "2026-09-14T10:00:00.000Z" }).list;
    list = applyRealtimeUpdateAndSort(list, { id: "c", created_at: "2026-09-14T11:30:00.000Z" });
    list = applyRealtimeDeleteAndSort(list, "b");
    expect(list.map((r) => r.id)).toEqual(["c", "z", "a"]);
    expect(isDesc(list)).toBe(true);
  });

  it("does not mutate inputs", () => {
    const snap = JSON.parse(JSON.stringify(rows));
    insertOnTopAndSortDesc(rows, { id: "z", created_at: "2026-09-14T10:00:00.000Z" });
    applyRealtimeUpdateAndSort(rows, { id: "a", created_at: "2026-09-14T12:00:00.000Z" });
    applyRealtimeDeleteAndSort(rows, "a");
    expect(rows).toEqual(snap);
  });
});
