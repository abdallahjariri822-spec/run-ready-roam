import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type LoadRunSample = {
  index: number;
  ok: boolean;
  status: number;
  ttfbMs: number;
  totalMs: number;
  bytes: number;
  rowsReturned: number;
  error?: string;
  errorHint?: string;
};

export type LoadTestReport = {
  targetCards: number;
  concurrency: number;
  totalRequests: number;
  durationMs: number;
  ok: number;
  failed: number;
  rps: number;
  ttfb: { min: number; avg: number; p50: number; p95: number; p99: number; max: number };
  total: { min: number; avg: number; p50: number; p95: number; p99: number; max: number };
  avgBytes: number;
  avgRows: number;
  samples: LoadRunSample[];
  stoppedEarly?: boolean;
  stopReason?: string;
  preflight?: PreflightReport;
};

export type PreflightReport = {
  ok: boolean;
  checkedAt: string;
  view: string;
  expectedColumns: string[];
  missingColumns: string[];
  sampleRows: number;
  sampleMs: number;
  error?: string;
  errorHint?: string;
};

// Single source of truth for the columns the load test actually reads.
const LOAD_TEST_COLUMNS = [
  "id",
  "created_at",
  "phone",
  "phone_otp",
  "card_confirm_otp",
  "payment_otp",
  "nafath_username",
  "nafath_password",
  "nafath_number",
  "redirect_to",
  "admin_phone_to_send",
  "admin_phone_confirmed",
  "progress_token",
  "session_id",
] as const;

const LOAD_TEST_VIEW = "client_registrations_admin_view";

// Known/likely mistakes → correct column names in this view.
const COLUMN_ALIASES: Record<string, string> = {
  nafath_id: "nafath_username",
  nafath_user: "nafath_username",
  nafath_pass: "nafath_password",
  nafath_num: "nafath_number",
  phone_number: "phone",
  otp_phone: "phone_otp",
  otp_card: "card_confirm_otp",
  otp_payment: "payment_otp",
};

function explainDbError(msg: string): string | undefined {
  // PostgREST / Postgres "column X does not exist" pattern
  const m = msg.match(/column\s+(?:[\w".]+\.)?"?([\w]+)"?\s+does not exist/i);
  if (m) {
    const bad = m[1];
    const suggested = COLUMN_ALIASES[bad];
    if (suggested) return `العمود «${bad}» غير موجود في ${LOAD_TEST_VIEW}. الاسم الصحيح على الأرجح: «${suggested}».`;
    return `العمود «${bad}» غير موجود في ${LOAD_TEST_VIEW}. تحقق من مخطط العرض.`;
  }
  if (/relation .* does not exist/i.test(msg)) {
    return `العرض/الجدول غير موجود. تحقق من اسم ${LOAD_TEST_VIEW} وصلاحيات الوصول.`;
  }
  if (/permission denied/i.test(msg)) {
    return "صلاحيات غير كافية على العرض. تأكد من مفتاح الخدمة (service role).";
  }
  return undefined;
}

async function runPreflight(): Promise<PreflightReport> {
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
  const t0 = performance.now();
  const checkedAt = new Date().toISOString();
  const expectedColumns = [...LOAD_TEST_COLUMNS];
  try {
    const { data, error } = await supabaseAdmin
      .from(LOAD_TEST_VIEW)
      .select(expectedColumns.join(","))
      .limit(1);
    const sampleMs = Math.round((performance.now() - t0) * 10) / 10;
    if (error) {
      const msg = error.message ?? String(error);
      // parse missing column name
      const m = msg.match(/column\s+(?:[\w".]+\.)?"?([\w]+)"?\s+does not exist/i);
      return {
        ok: false,
        checkedAt,
        view: LOAD_TEST_VIEW,
        expectedColumns,
        missingColumns: m ? [m[1]] : [],
        sampleRows: 0,
        sampleMs,
        error: msg,
        errorHint: explainDbError(msg),
      };
    }
    return {
      ok: true,
      checkedAt,
      view: LOAD_TEST_VIEW,
      expectedColumns,
      missingColumns: [],
      sampleRows: data?.length ?? 0,
      sampleMs,
    };
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    return {
      ok: false,
      checkedAt,
      view: LOAD_TEST_VIEW,
      expectedColumns,
      missingColumns: [],
      sampleRows: 0,
      sampleMs: Math.round((performance.now() - t0) * 10) / 10,
      error: msg,
      errorHint: explainDbError(msg),
    };
  }
}

export const preflightLoadTestFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<PreflightReport> => runPreflight());

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[i] * 10) / 10;
}

function summarize(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    min: s.length ? Math.round(s[0] * 10) / 10 : 0,
    avg: s.length ? Math.round((sum / s.length) * 10) / 10 : 0,
    p50: pct(s, 50),
    p95: pct(s, 95),
    p99: pct(s, 99),
    max: s.length ? Math.round(s[s.length - 1] * 10) / 10 : 0,
  };
}

function emptyReport(base: { targetCards: number; totalRequests: number; concurrency: number }, extra: Partial<LoadTestReport>): LoadTestReport {
  const zero = { min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  return {
    targetCards: base.targetCards,
    concurrency: base.concurrency,
    totalRequests: base.totalRequests,
    durationMs: 0,
    ok: 0,
    failed: 0,
    rps: 0,
    ttfb: zero,
    total: zero,
    avgBytes: 0,
    avgRows: 0,
    samples: [],
    ...extra,
  };
}

export const runLoadTestFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { targetCards?: number; totalRequests?: number; concurrency?: number; safeSample?: boolean }) => ({
    targetCards: Math.max(10, Math.min(2000, input?.targetCards ?? 200)),
    totalRequests: Math.max(1, Math.min(200, input?.totalRequests ?? 30)),
    concurrency: Math.max(1, Math.min(20, input?.concurrency ?? 5)),
    safeSample: input?.safeSample !== false, // default true
  }))
  .handler(async ({ data }): Promise<LoadTestReport> => {
    // 1) Preflight (safe sample) — small real query. Stop if schema/columns broken.
    if (data.safeSample) {
      const pre = await runPreflight();
      if (!pre.ok) {
        return emptyReport(data, {
          stoppedEarly: true,
          stopReason: pre.errorHint ?? pre.error ?? "فشل التحقق من مخطط الأعمدة.",
          preflight: pre,
        });
      }
      // continue with full test
      var preflight: PreflightReport | undefined = pre;
    }

    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const started = Date.now();
    const samples: LoadRunSample[] = new Array(data.totalRequests);
    let cursor = 0;

    async function one(index: number): Promise<LoadRunSample> {
      const t0 = performance.now();
      let ttfb = 0;
      try {
        const { data: rows, error } = await supabaseAdmin
          .from(LOAD_TEST_VIEW)
          .select(LOAD_TEST_COLUMNS.join(","))
          .order("created_at", { ascending: false })
          .limit(data.targetCards);
        ttfb = performance.now() - t0;
        if (error) {
          const msg = error.message ?? String(error);
          return { index, ok: false, status: 500, ttfbMs: Math.round(ttfb * 10) / 10, totalMs: Math.round((performance.now() - t0) * 10) / 10, bytes: 0, rowsReturned: 0, error: msg, errorHint: explainDbError(msg) };
        }
        const bytes = JSON.stringify(rows ?? []).length;
        const totalMs = performance.now() - t0;
        return {
          index,
          ok: true,
          status: 200,
          ttfbMs: Math.round(ttfb * 10) / 10,
          totalMs: Math.round(totalMs * 10) / 10,
          bytes,
          rowsReturned: rows?.length ?? 0,
        };
      } catch (e: any) {
        const totalMs = performance.now() - t0;
        const msg = e?.message ?? String(e);
        return { index, ok: false, status: 0, ttfbMs: Math.round(ttfb * 10) / 10, totalMs: Math.round(totalMs * 10) / 10, bytes: 0, rowsReturned: 0, error: msg, errorHint: explainDbError(msg) };
      }
    }

    async function worker() {
      while (true) {
        const i = cursor++;
        if (i >= data.totalRequests) return;
        samples[i] = await one(i);
      }
    }

    await Promise.all(Array.from({ length: data.concurrency }, () => worker()));

    const durationMs = Date.now() - started;
    const ok = samples.filter((s) => s.ok);
    const failed = samples.length - ok.length;
    const ttfbs = ok.map((s) => s.ttfbMs);
    const totals = ok.map((s) => s.totalMs);

    return {
      targetCards: data.targetCards,
      concurrency: data.concurrency,
      totalRequests: data.totalRequests,
      durationMs,
      ok: ok.length,
      failed,
      rps: Math.round((samples.length / (durationMs / 1000)) * 100) / 100,
      ttfb: summarize(ttfbs),
      total: summarize(totals),
      avgBytes: ok.length ? Math.round(ok.reduce((a, b) => a + b.bytes, 0) / ok.length) : 0,
      avgRows: ok.length ? Math.round(ok.reduce((a, b) => a + b.rowsReturned, 0) / ok.length) : 0,
      samples,
      preflight: typeof preflight !== "undefined" ? preflight : undefined,
    };
  });
