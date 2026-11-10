// Compute duplicate-customer groups across registration rows.
// Matches by normalized phone / national_id / email — any one match places
// two rows in the same "same person" group.

export type DupRow = {
  id: string;
  phone?: string | null;
  national_id?: string | null;
  email?: string | null;
  created_at?: string | null;
};

export type DupInfo = {
  count: number;   // total registrations for this person
  index: number;   // 1-based position, newest first
  groupKey: string;
  siblingIds: string[]; // other registration ids for the same person
};

const normPhone = (v?: string | null) => {
  const s = String(v ?? "").replace(/\D/g, "");
  if (!s) return "";
  // Keep last 9 digits so +9665... and 05... match.
  return s.slice(-9);
};
const normId = (v?: string | null) => String(v ?? "").replace(/\D/g, "");
const normEmail = (v?: string | null) => String(v ?? "").trim().toLowerCase();

export function buildDupMap<T extends DupRow>(rows: T[]): Map<string, DupInfo> {
  // Union-Find by any of the three keys.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x);
    if (!p || p === x) { parent.set(x, x); return x; }
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const r of rows) {
    const id = `id:${r.id}`;
    find(id);
    const p = normPhone(r.phone);
    const n = normId(r.national_id);
    const e = normEmail(r.email);
    if (p) union(id, `p:${p}`);
    if (n) union(id, `n:${n}`);
    if (e) union(id, `e:${e}`);
  }

  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const root = find(`id:${r.id}`);
    const arr = groups.get(root) ?? [];
    arr.push(r);
    groups.set(root, arr);
  }

  const result = new Map<string, DupInfo>();
  for (const [key, arr] of groups) {
    if (arr.length <= 1) continue;
    const sorted = [...arr].sort(
      (a, b) => (Date.parse(b.created_at ?? "") || 0) - (Date.parse(a.created_at ?? "") || 0),
    );
    sorted.forEach((r, i) => {
      result.set(r.id, {
        count: sorted.length,
        index: i + 1,
        groupKey: key,
        siblingIds: sorted.filter((s) => s.id !== r.id).map((s) => s.id),
      });
    });
  }
  return result;
}
