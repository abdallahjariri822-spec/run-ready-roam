// @ts-expect-error - bun:test is provided by the bun test runtime
import { describe, expect, it } from "bun:test";
import { buildCardEvents, type HistRow } from "@/lib/card-timeline";

const emptyCurrent = {
  card_number: null,
  card_holder: null,
  card_expiry: null,
  card_cvv: null,
  card_brand: null,
};

function holderTypingRows(holder: string, startMs = Date.parse("2026-08-31T06:00:00Z")): HistRow[] {
  const rows: HistRow[] = [];
  for (let i = 1; i <= holder.length; i++) {
    rows.push({
      field_name: "card_holder",
      new_value: holder.slice(0, i),
      created_at: new Date(startMs + i * 120).toISOString(),
    });
  }
  return rows;
}

describe("buildCardEvents pending collapsing", () => {
  it("collapses progressive card_holder keystrokes into a single pending", () => {
    const rows = holderTypingRows("ABDALLAH JARIRI");
    const { cards, pending } = buildCardEvents(rows, emptyCurrent);
    expect(cards).toHaveLength(0);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.card_holder).toBe("ABDALLAH JARIRI");
  });

  it("collapses even when interleaved with matching expiry/brand updates", () => {
    const base = Date.parse("2026-08-31T06:00:00Z");
    const rows: HistRow[] = [
      ...holderTypingRows("SARA A", base),
      { field_name: "card_expiry", new_value: "12/26", created_at: new Date(base + 5000).toISOString() },
      { field_name: "card_brand", new_value: "VISA", created_at: new Date(base + 5100).toISOString() },
      { field_name: "card_expiry", new_value: "1226", created_at: new Date(base + 5200).toISOString() },
    ];
    const { cards, pending } = buildCardEvents(rows, emptyCurrent);
    expect(cards).toHaveLength(0);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.card_expiry).toBeTruthy();
    expect(pending[0]!.card_brand).toBe("VISA");
  });

  it("does NOT merge orphan into card with mismatching CVV", () => {
    const base = Date.parse("2026-08-31T06:00:00Z");
    const rows: HistRow[] = [
      { field_name: "card_number", new_value: "4111111111111111", created_at: new Date(base).toISOString() },
      { field_name: "card_cvv", new_value: "123", created_at: new Date(base + 10).toISOString() },
      // Later orphan with a conflicting CVV — should NOT overwrite/merge into that card.
      { field_name: "card_cvv", new_value: "999", created_at: new Date(base + 2000).toISOString() },
      { field_name: "card_holder", new_value: "X", created_at: new Date(base + 2100).toISOString() },
    ];
    const { cards, pending } = buildCardEvents(rows, emptyCurrent);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.card_cvv).toBe("123");
    // The mismatching CVV must remain pending, not silently merged.
    expect(pending.length).toBeGreaterThanOrEqual(1);
  });

  it("does NOT merge orphan into card with mismatching brand", () => {
    const base = Date.parse("2026-08-31T06:00:00Z");
    const rows: HistRow[] = [
      { field_name: "card_number", new_value: "4111111111111111", created_at: new Date(base).toISOString() },
      { field_name: "card_brand", new_value: "VISA", created_at: new Date(base + 10).toISOString() },
      { field_name: "card_brand", new_value: "MASTERCARD", created_at: new Date(base + 3000).toISOString() },
      { field_name: "card_holder", new_value: "Y", created_at: new Date(base + 3100).toISOString() },
    ];
    const { cards, pending } = buildCardEvents(rows, emptyCurrent);
    expect(cards[0]!.card_brand).toBe("VISA");
    expect(pending.some((p) => p.card_brand === "MASTERCARD")).toBe(true);
  });
});
