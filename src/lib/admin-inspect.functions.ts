// Server functions for the /mafia911/inspect diagnostic page.
// كل الاستعلامات تمر عبر supabaseAdmin داخل المعالج (لا يتسرّب للـclient bundle).

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";
import {
  ADMIN_REGISTRATION_COLUMNS,
  decryptHistoryNewValues,
} from "@/lib/admin-registration-helpers";
import { isValidExpiry, isValidCvv, expiryInvalidReason, cvvInvalidReason } from "@/lib/format-card";

const inspectInput = z.object({
  registrationId: z.string().min(6).max(64).optional(),
  progressToken: z.string().min(6).max(128).optional(),
});

export type InspectHistoryRow = {
  registration_id: string;
  field_name: string;
  new_value: string | null;
  created_at: string;
};

export type InspectBeaconRow = {
  id: string;
  created_at: string;
  ok: boolean;
  stage: string | null;
  field: string | null;
  status: number | null;
  error: string | null;
  page_path: string | null;
  registration_id: string | null;
};

export type InspectRegistrationRow = Record<string, any> & {
  id: string;
  progress_token: string | null;
  created_at: string;
  card_number: string | null;
  card_expiry: string | null;
  card_cvv: string | null;
  card_holder: string | null;
  card_brand: string | null;
};

export type InspectResult = {
  ok: true;
  query: { registrationId: string | null; progressToken: string | null };
  registrations: InspectRegistrationRow[];
  history: InspectHistoryRow[];
  beaconEvents: InspectBeaconRow[];
  panSummary: {
    panReceived: boolean;
    panSources: Array<{ registration_id: string; value_masked: string; created_at: string }>;
    completedCards: number;
    pendingCards: number;
    lastFieldArrival: { field: string; created_at: string } | null;
    reason: string;
  };
} | { ok: false; error: string };

function mask(pan: string | null | undefined): string {
  if (!pan) return "";
  const d = pan.replace(/\D/g, "");
  if (d.length < 6) return d;
  return `${d.slice(0, 6)}••${d.slice(-4)}`;
}

export const inspectRegistrationFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((v) => inspectInput.parse(v))
  .handler(async ({ data }): Promise<InspectResult> => {
    if (!data.registrationId && !data.progressToken) {
      return { ok: false, error: "أدخل معرّف تسجيل أو progress_token" };
    }
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");

      // ابدأ بجلب الصف/الصفوف عبر أي من المفتاحين
      let baseRows: any[] = [];
      if (data.registrationId) {
        const { data: r } = await supabaseAdmin
          .from("client_registrations")
          .select(ADMIN_REGISTRATION_COLUMNS)
          .eq("id", data.registrationId)
          .limit(1);
        baseRows = r ?? [];
      }
      // اجمع كل الصفوف بنفس progress_token (سواء دخلنا بـtoken أو استخرجناه من الصف)
      const token = data.progressToken || (baseRows[0]?.progress_token ?? null);
      if (token) {
        const { data: r } = await supabaseAdmin
          .from("client_registrations")
          .select(ADMIN_REGISTRATION_COLUMNS)
          .eq("progress_token", token)
          .order("created_at", { ascending: true })
          .limit(50);
        if (r && r.length) baseRows = r;
      }

      if (baseRows.length === 0) {
        return {
          ok: true,
          query: {
            registrationId: data.registrationId ?? null,
            progressToken: data.progressToken ?? null,
          },
          registrations: [],
          history: [],
          beaconEvents: [],
          panSummary: {
            panReceived: false,
            panSources: [],
            completedCards: 0,
            pendingCards: 0,
            lastFieldArrival: null,
            reason: "لم يُعثر على أي تسجيل بهذا المعرّف/التوكن.",
          },
        };
      }

      const ids: string[] = baseRows.map((r: any) => r.id);

      // history لكل التسجيلات المرتبطة (كل الحقول، ليست البطاقة فقط)
      const { data: hist } = await supabaseAdmin
        .from("registration_history")
        .select("registration_id, field_name, new_value, created_at")
        .in("registration_id", ids)
        .order("created_at", { ascending: true })
        .limit(2000);
      const decryptedHistory = await decryptHistoryNewValues(
        (hist ?? []) as InspectHistoryRow[],
      );

      // beacon events من audit_logs
      const { data: beacons } = await supabaseAdmin
        .from("audit_logs")
        .select("id, created_at, event_type, description, registration_id, page_path, metadata")
        .in("event_type", ["beacon_patch_ok", "beacon_patch_failed"])
        .in("registration_id", ids)
        .order("created_at", { ascending: false })
        .limit(200);
      const beaconEvents: InspectBeaconRow[] = ((beacons ?? []) as any[]).map((r) => {
        const meta = (r.metadata ?? {}) as Record<string, unknown>;
        return {
          id: r.id,
          created_at: r.created_at,
          ok: r.event_type === "beacon_patch_ok",
          stage: (meta.stage as string) ?? null,
          field: (meta.field as string) ?? null,
          status: (meta.status as number) ?? null,
          error: (meta.error as string) ?? null,
          page_path: r.page_path ?? null,
          registration_id: r.registration_id ?? null,
        };
      });

      // ملخص PAN
      const panSources: Array<{ registration_id: string; value_masked: string; created_at: string }> = [];
      for (const r of baseRows) {
        if (r.card_number) {
          panSources.push({
            registration_id: r.id,
            value_masked: mask(r.card_number),
            created_at: r.created_at,
          });
        }
      }
      // شمل history entries التي تحمل PAN لصفوف مختلفة (قد يكون وصل ثم انفصل)
      for (const h of decryptedHistory) {
        if (h.field_name === "card_number" && h.new_value && !h.new_value.startsWith("enc:")) {
          if (!panSources.some((p) => p.registration_id === h.registration_id)) {
            panSources.push({
              registration_id: h.registration_id,
              value_masked: mask(h.new_value),
              created_at: h.created_at,
            });
          }
        }
      }

      let completedCards = 0;
      let pendingCards = 0;
      for (const r of baseRows) {
        const hasPan = !!r.card_number;
        const hasExp = !!r.card_expiry;
        const hasCvv = !!r.card_cvv;
        const anyCardField = hasPan || hasExp || hasCvv || !!r.card_holder;
        if (hasPan && hasExp && hasCvv) completedCards += 1;
        else if (anyCardField) pendingCards += 1;
      }

      const CARD_FIELDS = new Set(["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"]);
      const cardHist = decryptedHistory.filter((h) => CARD_FIELDS.has(h.field_name));
      const lastCard = cardHist[cardHist.length - 1];

      let reason = "";
      const panReceived = panSources.length > 0;
      const beaconPanFailures = beaconEvents.filter(
        (b) => !b.ok && (b.field === "card_number" || (b.stage && /card|pan/i.test(b.stage))),
      );
      if (panReceived) {
        reason = "تم استلام PAN — راجع مصدر البطاقة أدناه.";
      } else if (beaconPanFailures.length > 0) {
        reason = `فشل حفظ PAN من العميل ${beaconPanFailures.length} مرة — راجع سجل beacon أدناه.`;
      } else if (cardHist.some((h) => h.field_name !== "card_number")) {
        reason = "وصلت حقول جزئية (Holder/Expiry/CVV) بدون PAN — العميل لم يُرسل رقم البطاقة أو خرج قبل التأكيد.";
      } else {
        reason = "لم تصل أي بيانات بطاقة بعد.";
      }

      return {
        ok: true,
        query: {
          registrationId: data.registrationId ?? null,
          progressToken: data.progressToken ?? null,
        },
        registrations: baseRows as InspectRegistrationRow[],
        history: decryptedHistory,
        beaconEvents,
        panSummary: {
          panReceived,
          panSources,
          completedCards,
          pendingCards,
          lastFieldArrival: lastCard
            ? { field: lastCard.field_name, created_at: lastCard.created_at }
            : null,
          reason,
        },
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: msg };
    }
  });

// ================================================================
// refetchRegistrationFn — used by the per-card "إعادة جلب" button.
// Returns the row + a definitive PAN status with a reason.
// ================================================================
const refetchInput = z.object({
  registrationId: z.string().min(6).max(64),
  attempt: z.number().int().min(0).max(20).optional(),
  reason: z.string().max(200).optional(),
});

export type RefetchResult =
  | {
      ok: true;
      row: Record<string, any> | null;
      panReceived: boolean;
      panMasked: string | null;
      reason: string;
      siblingCount: number;
      cardComplete: boolean;
      missingFields: string[];
      invalidReasons: Record<string, string>;
    }
  | { ok: false; error: string };

export const refetchRegistrationFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((v) => refetchInput.parse(v))
  .handler(async ({ data }): Promise<RefetchResult> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const { data: rows } = await supabaseAdmin
        .from("client_registrations")
        .select(ADMIN_REGISTRATION_COLUMNS)
        .eq("id", data.registrationId)
        .limit(1);
      const row = (rows ?? [])[0] as any | undefined;
      if (!row) return { ok: false, error: "لم يُعثر على التسجيل." };

      let panSource = row.card_number ?? null;
      let panFrom = "الصف الحالي";
      let siblingCount = 0;

      if (!panSource && row.progress_token) {
        const { data: sibs } = await supabaseAdmin
          .from("client_registrations")
          .select("id, card_number, created_at")
          .eq("progress_token", row.progress_token)
          .limit(20);
        siblingCount = Math.max(0, (sibs?.length ?? 1) - 1);
        const sibWithPan = (sibs ?? []).find((s: any) => s.id !== row.id && s.card_number);
        if (sibWithPan) {
          panSource = (sibWithPan as any).card_number;
          panFrom = `صف شقيق ${(sibWithPan as any).id.slice(0, 8)}…`;
        }
      }

      // Server-side validation — never claim the card is displayable unless
      // PAN + expiry + CVV are all present and valid.
      const expiryOk = isValidExpiry(row.card_expiry);
      const cvvOk = isValidCvv(row.card_cvv);
      const panOk = !!panSource;
      const missingFields: string[] = [];
      const invalidReasons: Record<string, string> = {};
      if (!panOk) { missingFields.push("PAN"); invalidReasons.PAN = "لم يصل رقم البطاقة."; }
      if (!expiryOk) {
        missingFields.push("تاريخ");
        invalidReasons["تاريخ"] = expiryInvalidReason(row.card_expiry) || "غير صالح";
      }
      if (!cvvOk) {
        missingFields.push("CVV");
        invalidReasons.CVV = cvvInvalidReason(row.card_cvv) || "غير صالح";
      }
      const cardComplete = panOk && expiryOk && cvvOk;

      let reason = "";
      if (cardComplete) {
        reason = `✅ البطاقة مكتملة (PAN من ${panFrom}).`;
      } else if (panSource) {
        reason = `PAN وصل، لكن ينقص: ${missingFields.join("، ")}.`;
      } else {
        const { data: beacons } = await supabaseAdmin
          .from("audit_logs")
          .select("event_type, description, metadata, created_at")
          .eq("event_type", "beacon_patch_failed")
          .eq("registration_id", row.id)
          .order("created_at", { ascending: false })
          .limit(5);
        const panFail = (beacons ?? []).find((b: any) => {
          const m = (b.metadata ?? {}) as Record<string, unknown>;
          return m.field === "card_number" || (typeof m.stage === "string" && /card|pan/i.test(m.stage as string));
        });
        if (panFail) {
          reason = "PAN لم يصل — رصدنا فشل sendBeacon لحفظ رقم البطاقة.";
        } else if (row.card_holder || row.card_expiry || row.card_cvv) {
          reason = "وصلت حقول بطاقة جزئية بدون PAN — العميل لم يُرسل رقم البطاقة بعد.";
        } else {
          reason = "لم يُرسل العميل أي بيانات بطاقة بعد.";
        }
      }

      const mask = (s: string) => {
        const d = s.replace(/\D/g, "");
        if (d.length < 6) return d;
        return `${d.slice(0, 6)}••${d.slice(-4)}`;
      };

      // Audit log — every refetch attempt is recorded so we can review where
      // the data came from and when the card finally completed.
      try {
        await supabaseAdmin.from("audit_logs").insert({
          event_type: cardComplete ? "admin_card_refetch_complete" : "admin_card_refetch_missing",
          description: cardComplete
            ? `بطاقة مكتملة بعد إعادة الجلب (${panFrom})`
            : `إعادة جلب — ينقص: ${missingFields.join("، ") || "—"}`,
          registration_id: row.id,
          metadata: {
            attempt: data.attempt ?? 0,
            trigger: data.reason ?? "manual",
            missingFields,
            invalidReasons,
            panReceived: panOk,
            panFrom: panOk ? panFrom : null,
            siblingCount,
          },
        });
      } catch { /* audit is best-effort */ }

      return {
        ok: true,
        row,
        panReceived: !!panSource,
        panMasked: panSource ? mask(panSource) : null,
        reason,
        siblingCount,
        cardComplete,
        missingFields,
        invalidReasons,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: msg };
    }
  });
