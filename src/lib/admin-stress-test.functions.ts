import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type StressBatchResult = {
  index: number;
  size: number;
  matched: number;
  withIp: number;
  withCountry: number;
  ms: number;
  ok: boolean;
  error?: string;
};

export type StressReport = {
  windowHours: number;
  sampledRegistrations: number;
  chunkSize: number;
  totalBatches: number;
  totalSessionRows: number;
  uniqueMatched: number;
  withIp: number;
  withCountry: number;
  coveragePct: number;
  ipCoveragePct: number;
  countryCoveragePct: number;
  durationMs: number;
  unbatchedTest: {
    tried: number;
    ok: boolean;
    error?: string;
  };
  batches: StressBatchResult[];
};

export const runStressTestFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { windowHours?: number; chunkSize?: number; limit?: number }) => ({
    windowHours: Math.max(1, Math.min(24 * 30, input?.windowHours ?? 24)),
    chunkSize: Math.max(50, Math.min(500, input?.chunkSize ?? 200)),
    limit: Math.max(50, Math.min(5000, input?.limit ?? 2000)),
  }))
  .handler(async ({ data }): Promise<StressReport> => {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const started = Date.now();
    const since = new Date(Date.now() - data.windowHours * 60 * 60 * 1000).toISOString();

    const { data: regs, error: regErr } = await supabaseAdmin
      .from("client_registrations_admin_view")
      .select("id")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (regErr) throw new Error(regErr.message);

    const ids = (regs ?? []).map((r: any) => r.id).filter(Boolean) as string[];
    const batches: StressBatchResult[] = [];
    const seen = new Map<string, { ip: string | null; country: string | null }>();

    for (let i = 0; i < ids.length; i += data.chunkSize) {
      const chunk = ids.slice(i, i + data.chunkSize);
      const t0 = Date.now();
      const { data: rows, error } = await supabaseAdmin
        .from("visitor_sessions")
        .select("registration_id, ip_address, country")
        .in("registration_id", chunk)
        .order("last_seen", { ascending: false });
      const ms = Date.now() - t0;
      if (error) {
        batches.push({ index: batches.length, size: chunk.length, matched: 0, withIp: 0, withCountry: 0, ms, ok: false, error: error.message });
        continue;
      }
      let matched = 0, withIp = 0, withCountry = 0;
      for (const row of (rows ?? []) as any[]) {
        if (!row.registration_id || seen.has(row.registration_id)) continue;
        matched++;
        if (row.ip_address) withIp++;
        if (row.country) withCountry++;
        seen.set(row.registration_id, { ip: row.ip_address, country: row.country });
      }
      batches.push({
        index: batches.length,
        size: chunk.length,
        matched,
        withIp,
        withCountry,
        ms,
        ok: true,
      });
    }

    const totalSessionRows = batches.reduce((s, b) => s + b.matched, 0);
    const uniqueMatched = seen.size;
    const withIp = [...seen.values()].filter((v) => v.ip).length;
    const withCountry = [...seen.values()].filter((v) => v.country).length;

    // اختبار الطريقة القديمة (بدون تقسيم) لإثبات أن الإصلاح ضروري
    const unbatchedIds = ids.slice(0, Math.min(1000, ids.length));
    let unbatched = { tried: unbatchedIds.length, ok: true as boolean, error: undefined as string | undefined };
    if (unbatchedIds.length >= 300) {
      const { error: bigErr } = await supabaseAdmin
        .from("visitor_sessions")
        .select("registration_id")
        .in("registration_id", unbatchedIds);
      if (bigErr) {
        unbatched.ok = false;
        unbatched.error = bigErr.message;
      }
    }

    const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

    return {
      windowHours: data.windowHours,
      sampledRegistrations: ids.length,
      chunkSize: data.chunkSize,
      totalBatches: batches.length,
      totalSessionRows,
      uniqueMatched,
      withIp,
      withCountry,
      coveragePct: pct(uniqueMatched, ids.length),
      ipCoveragePct: pct(withIp, ids.length),
      countryCoveragePct: pct(withCountry, ids.length),
      durationMs: Date.now() - started,
      unbatchedTest: unbatched,
      batches,
    };
  });
