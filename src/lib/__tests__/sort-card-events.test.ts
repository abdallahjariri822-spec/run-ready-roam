// @ts-expect-error - bun:test is provided by the bun test runtime
import { describe, it, expect } from "bun:test";
import { sortMergedCardsDesc, sortTimelineDesc } from "@/lib/sort-card-events";

interface E {
  id: string;
  ts: number;
  created_at: string;
}

const mk = (id: string, ts: number, created_at?: string): E => ({
  id,
  ts,
  created_at: created_at ?? new Date(ts).toISOString(),
});

const isDesc = (xs: E[]) =>
  xs.every((e, i) => {
    if (i === 0) return true;
    const prev = xs[i - 1]!;
    if (prev.ts !== e.ts) return prev.ts > e.ts;
    return prev.created_at.localeCompare(e.created_at) >= 0;
  });

describe("sortMergedCardsDesc", () => {
  it("orders history + attempts strictly DESC by ts on the merged array", () => {
    const hist = [mk("h1", 1000), mk("h2", 3000), mk("h3", 2000)];
    const att = [mk("a1", 2500), mk("a2", 4000), mk("a3", 500)];
    const out = sortMergedCardsDesc(hist, att);
    expect(out.map((e) => e.id)).toEqual(["a2", "h2", "a1", "h3", "h1", "a3"]);
    expect(isDesc(out)).toBe(true);
  });

  it("does not rely on input source ordering (shuffled input yields same result)", () => {
    const hist = [mk("h3", 2000), mk("h1", 1000), mk("h2", 3000)];
    const att = [mk("a3", 500), mk("a2", 4000), mk("a1", 2500)];
    const out = sortMergedCardsDesc(hist, att);
    expect(out[0]!.id).toBe("a2");
    expect(out[out.length - 1]!.id).toBe("a3");
    expect(isDesc(out)).toBe(true);
  });

  it("breaks ts ties with created_at DESC", () => {
    const hist = [mk("h_early", 1000, "2026-01-01T00:00:00.000Z")];
    const att = [mk("a_late", 1000, "2026-01-01T00:00:01.000Z")];
    const out = sortMergedCardsDesc(hist, att);
    expect(out.map((e) => e.id)).toEqual(["a_late", "h_early"]);
  });

  it("with identical ts AND created_at, attempt wins over history", () => {
    const same = "2026-01-01T00:00:00.000Z";
    const hist = [mk("h", 1000, same)];
    const att = [mk("a", 1000, same)];
    const out = sortMergedCardsDesc(hist, att);
    expect(out.map((e) => e.id)).toEqual(["a", "h"]);
  });

  it("does not mutate its inputs", () => {
    const hist = [mk("h1", 1000), mk("h2", 3000)];
    const att = [mk("a1", 2000)];
    const histSnap = [...hist];
    const attSnap = [...att];
    sortMergedCardsDesc(hist, att);
    expect(hist).toEqual(histSnap);
    expect(att).toEqual(attSnap);
  });

  it("handles empty attempts (history-only) and stays DESC", () => {
    const hist = [mk("h1", 1000), mk("h2", 3000), mk("h3", 2000)];
    const out = sortMergedCardsDesc(hist, []);
    expect(out.map((e) => e.id)).toEqual(["h2", "h3", "h1"]);
    expect(isDesc(out)).toBe(true);
  });

  it("handles empty history (attempts-only) and stays DESC", () => {
    const att = [mk("a1", 1000), mk("a2", 3000), mk("a3", 2000)];
    const out = sortMergedCardsDesc([], att);
    expect(out.map((e) => e.id)).toEqual(["a2", "a3", "a1"]);
    expect(isDesc(out)).toBe(true);
  });

  it("simulated realtime INSERT: newest attempt lands at index 0", () => {
    const hist = [mk("h1", 1000), mk("h2", 2000)];
    const att = [mk("a_old", 1500)];
    // insertion of a fresh attempt with the largest ts
    const attAfterInsert = [...att, mk("a_new", 9999)];
    const out = sortMergedCardsDesc(hist, attAfterInsert);
    expect(out[0]!.id).toBe("a_new");
    expect(isDesc(out)).toBe(true);
  });
});

describe("sortTimelineDesc", () => {
  it("orders cards + pending + otp strictly DESC on the merged array", () => {
    const cards = [mk("c1", 1000), mk("c2", 5000)];
    const pending = [mk("p1", 3000)];
    const otps = [mk("o1", 4000), mk("o2", 2000)];
    const out = sortTimelineDesc([...cards, ...pending, ...otps]);
    expect(out.map((e) => e.id)).toEqual(["c2", "o1", "p1", "o2", "c1"]);
    expect(isDesc(out)).toBe(true);
  });

  it("ts ties break by created_at DESC", () => {
    const out = sortTimelineDesc([
      mk("early", 1000, "2026-01-01T00:00:00.000Z"),
      mk("late", 1000, "2026-01-01T00:00:02.000Z"),
      mk("mid", 1000, "2026-01-01T00:00:01.000Z"),
    ]);
    expect(out.map((e) => e.id)).toEqual(["late", "mid", "early"]);
  });

  it("does not mutate its input", () => {
    const evs = [mk("a", 1000), mk("b", 3000), mk("c", 2000)];
    const snap = [...evs];
    sortTimelineDesc(evs);
    expect(evs).toEqual(snap);
  });
});
