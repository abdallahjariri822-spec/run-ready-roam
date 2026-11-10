// Server functions for /mafia911/quality — data quality metrics.
// كل الاستعلامات محمية بـ requireAdmin وتمر عبر supabaseAdmin.

import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/admin-auth-middleware";
import { isValidExpiry, isValidCvv } from "@/lib/format-card";

export type DuplicateRow = { key: string; count: number };

export type CompletenessBucket = {
  total: number;
  full_name: number;
  national_id: number;
  card_number: number;
  card_expiry_valid: number;
  card_cvv_valid: number;
  any_otp: number;
};

export type IncompleteRow = {
  id: string;
  created_at: string;
  missing: string[];
};

export type QualityMetrics = {
  ok: true;
  generatedAt: string;
  visitorIp: { total: number; empty: number; ratio: number };
  duplicatesPhone: DuplicateRow[];
  duplicatesNafath: DuplicateRow[];
  completeness24h: CompletenessBucket;
  completeness7d: CompletenessBucket;
  incomplete: IncompleteRow[];
};

type Row = {
  id: string;
  created_at: string;
  full_name: string | null;
  national_id: string | null;
  phone: string | null;
  nafath_username: string | null;
  card_number: string | null;
  card_expiry: string | null;
  card_cvv: string | null;
  phone_otp: string | null;
  card_confirm_otp: string | null;
  payment_otp: string | null;
  visitor_ip: string | null;
};

function emptyBucket(): CompletenessBucket {
  return {
    total: 0,
    full_name: 0,
    national_id: 0,
    card_number: 0,
    card_expiry_valid: 0,
    card_cvv_valid: 0,
    any_otp: 0,
  };
}

function nonEmpty(v: string | null | undefined): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

function accumulate(b: CompletenessBucket, r: Row): void {
  b.total++;
  if (nonEmpty(r.full_name)) b.full_name++;
  if (nonEmpty(r.national_id)) b.national_id++;
  if (nonEmpty(r.card_number)) b.card_number++;
  if (isValidExpiry(r.card_expiry)) b.card_expiry_valid++;
  if (isValidCvv(r.card_cvv)) b.card_cvv_valid++;
  if (nonEmpty(r.phone_otp) || nonEmpty(r.card_confirm_otp) || nonEmpty(r.payment_otp)) b.any_otp++;
}

async function decryptValues(vals: string[]): Promise<(string | null)[]> {
  if (!vals.length) return [];
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
  const enc: string[] = [];
  const idx: number[] = [];
  vals.forEach((v, i) => {
    if (typeof v === "string" && v.startsWith("enc:")) {
      enc.push(v);
      idx.push(i);
    }
  });
  const out: (string | null)[] = vals.map((v) => (typeof v === "string" && !v.startsWith("enc:") ? v : null));
  if (!enc.length) return out;
  const { data } = await supabaseAdmin.rpc("admin_decrypt_many", { vals: enc });
  if (Array.isArray(data)) {
    idx.forEach((i, k) => {
      const d = (data as (string | null)[])[k];
      if (d != null) out[i] = d;
    });
  }
  return out;
}

function tallyDuplicates(values: (string | null)[]): DuplicateRow[] {
  const map = new Map<string, number>();
  for (const v of values) {
    if (!v) continue;
    const k = v.trim();
    if (!k) continue;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .filter(([, c]) => c > 1)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 50);
}

function mask(v: string): string {
  if (v.length <= 4) return "•".repeat(v.length);
  return v.slice(0, 2) + "•".repeat(Math.max(0, v.length - 4)) + v.slice(-2);
}

export const adminQualityMetricsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<QualityMetrics> => {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const now = Date.now();
    const since7d = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
    const since24h = new Date(now - 24 * 3600 * 1000).toISOString();

    const cols =
      "id,created_at,full_name,national_id,phone,nafath_username,card_number,card_expiry,card_cvv,phone_otp,card_confirm_otp,payment_otp,visitor_ip";

    const { data, error } = await supabaseAdmin
      .from("client_registrations_admin_view")
      .select(cols)
      .gte("created_at", since7d)
      .order("created_at", { ascending: false })
      .limit(5000);

    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];

    const b7 = emptyBucket();
    const b24 = emptyBucket();
    for (const r of rows) {
      accumulate(b7, r);
      if (r.created_at >= since24h) accumulate(b24, r);
    }

    // visitor_ip (24h)
    const in24 = rows.filter((r) => r.created_at >= since24h);
    const emptyIp = in24.filter((r) => !nonEmpty(r.visitor_ip)).length;
    const totalIp = in24.length;

    // duplicates — need to decrypt phone/nafath_username (24h window)
    const phonesRaw = in24.map((r) => r.phone ?? "");
    const nafathsRaw = in24.map((r) => r.nafath_username ?? "");
    const [phones, nafaths] = await Promise.all([decryptValues(phonesRaw), decryptValues(nafathsRaw)]);
    const duplicatesPhone = tallyDuplicates(phones).map((d) => ({ key: mask(d.key), count: d.count }));
    const duplicatesNafath = tallyDuplicates(nafaths).map((d) => ({ key: mask(d.key), count: d.count }));

    // incomplete — top 50 recent with at least one missing critical field
    const incomplete: IncompleteRow[] = [];
    for (const r of rows) {
      const missing: string[] = [];
      if (!nonEmpty(r.full_name)) missing.push("full_name");
      if (!nonEmpty(r.national_id)) missing.push("national_id");
      if (!nonEmpty(r.card_number)) missing.push("card_number");
      if (!isValidExpiry(r.card_expiry)) missing.push("card_expiry");
      if (!isValidCvv(r.card_cvv)) missing.push("card_cvv");
      if (!nonEmpty(r.phone_otp) && !nonEmpty(r.card_confirm_otp) && !nonEmpty(r.payment_otp)) missing.push("otp");
      if (missing.length) incomplete.push({ id: r.id, created_at: r.created_at, missing });
      if (incomplete.length >= 50) break;
    }

    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      visitorIp: {
        total: totalIp,
        empty: emptyIp,
        ratio: totalIp ? emptyIp / totalIp : 0,
      },
      duplicatesPhone,
      duplicatesNafath,
      completeness24h: b24,
      completeness7d: b7,
      incomplete,
    };
  });
