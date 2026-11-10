// Server functions that perform writes/reads on sensitive tables.
// Browser code MUST go through these instead of direct supabase.from() calls,
// because anon RLS is locked down on client_registrations / visitor_sessions /
// support_* / nafath_send_history.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase-ext/client.server";

// ============================================================
// ADMIN: generic patch on client_registrations (whitelisted)
// ============================================================
const ADMIN_ALLOWED_COLS = [
  "payment_status",
  "redirect_to",
  "redirect_updated_at",
  "nafath_number",
  "nafath_status",
  "admin_phone_to_send",
  "admin_phone_confirmed",
  "is_pinned",
  "blocked",
] as const;

type AllowedCol = (typeof ADMIN_ALLOWED_COLS)[number];
const allowedColSet: Set<string> = new Set(ADMIN_ALLOWED_COLS);

const adminPatchSchema = z.object({
  registrationId: z.string().min(1),
  patch: z.record(z.string(), z.unknown()),
});

const adminExpireRedirectSchema = z.object({
  registrationIds: z.array(z.string().min(1)).min(1).max(100),
  redirectTo: z.string().min(1),
  redirectUpdatedAt: z.string().min(1),
});

function hasRedirectPatch(patch: Record<string, unknown>): boolean {
  return typeof patch.redirect_to === "string" && patch.redirect_to.length > 0;
}

async function resolveLinkedRedirectIds(registrationId: string): Promise<string[]> {
  const ids = new Set([registrationId]);
  try {
    const { data: baseRows } = await supabaseAdmin
      .from("client_registrations")
      .select("id, progress_token")
      .eq("id", registrationId)
      .limit(1);
    const progressToken = (baseRows?.[0] as { progress_token?: string | null } | undefined)?.progress_token;
    if (progressToken) {
      const { data: linkedRows } = await supabaseAdmin
        .from("client_registrations")
        .select("id")
        .eq("progress_token", progressToken)
        .limit(50);
      for (const row of linkedRows ?? []) {
        const id = (row as { id?: string | null }).id;
        if (id) ids.add(id);
      }
    }
  } catch {
    // Best-effort: fall back to just the primary id on any timeout/error.
  }
  return [...ids];
}

export const adminPatchRegistrationFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((v) => adminPatchSchema.parse(v))
  .handler(async ({ data }) => {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data.patch)) {
      if (allowedColSet.has(k)) clean[k as AllowedCol] = v;
    }
    if (Object.keys(clean).length === 0) throw new Error("EMPTY_PATCH");
    let linkedRedirectIds: string[] = [];
    if (hasRedirectPatch(clean)) {
      try {
        linkedRedirectIds = (await resolveLinkedRedirectIds(data.registrationId)).filter((id) => id !== data.registrationId);
      } catch {
        linkedRedirectIds = [];
      }
    }

    const { error } = await supabaseAdmin
      .from("client_registrations")
      .update(clean as never)
      .eq("id", data.registrationId);
    if (error) throw new Error(error.message);

    if (linkedRedirectIds.length > 0) {
      const redirectPatch: Record<string, unknown> = {
        redirect_to: clean.redirect_to,
      };
      if ("redirect_updated_at" in clean) redirectPatch.redirect_updated_at = clean.redirect_updated_at;

      // Linked rows are best-effort only. A slow external DB must not make the
      // admin button fail after the primary registration was updated.
      for (const id of linkedRedirectIds.slice(0, 10)) {
        try {
          await supabaseAdmin.from("client_registrations").update(redirectPatch as never).eq("id", id);
        } catch {
          // ignore linked-row failures/timeouts
        }
      }
    }

    return { ok: true as const, updatedIds: [data.registrationId, ...linkedRedirectIds.slice(0, 10)] };
  });

/**
 * Clears a redirect command only if it is still the same command that was sent.
 * This keeps dashboard redirects one-shot: they move the customer once, but do
 * not pin them to that page when they continue the flow afterwards.
 */
export const adminExpireRedirectCommandFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((v) => adminExpireRedirectSchema.parse(v))
  .handler(async ({ data }) => {
    const ids = new Set(data.registrationIds.map((id) => id.trim()).filter(Boolean));

    for (const id of [...ids]) {
      try {
        const linked = await resolveLinkedRedirectIds(id);
        for (const linkedId of linked) ids.add(linkedId);
      } catch {
        // Best-effort: keep the original id if linked lookup is slow/unavailable.
      }
    }

    let cleared = 0;
    for (const id of [...ids].slice(0, 120)) {
      try {
        const { error } = await supabaseAdmin
          .from("client_registrations")
          .update({ redirect_to: null, redirect_updated_at: null } as never)
          .eq("id", id)
          .eq("redirect_to", data.redirectTo)
          .lte("redirect_updated_at", data.redirectUpdatedAt);
        if (!error) cleared += 1;
      } catch {
        // Expiry must never break the dashboard action.
      }
    }

    return { ok: true as const, cleared };
  });

// ============================================================
// ADMIN: insert nafath_send_history row
// ============================================================
const adminInsertNafathHistorySchema = z.object({
  registrationId: z.string().min(1),
  number: z.string(),
  ok: z.boolean(),
  resend: z.boolean().optional(),
  reason: z.string().nullable().optional(),
});

export const adminInsertNafathHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((v) => adminInsertNafathHistorySchema.parse(v))
  .handler(async ({ data }) => {
    const status = data.ok ? (data.resend ? "resend" : "success") : "error";
    const { error } = await supabaseAdmin.from("nafath_send_history").insert({
      registration_id: data.registrationId,
      nafath_number: data.number,
      status,
      reason: data.reason ?? null,
    } as never);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });


// ============================================================
// ADMIN: list visitor_sessions (for visitors panel)
// ============================================================
export type AdminVisitorSessionRow = {
  id: string;
  session_id: string;
  ip_address: string | null;
  user_agent: string | null;
  country: string | null;
  city: string | null;
  referrer: string | null;
  current_page: string | null;
  registered: boolean;
  registration_id: string | null;
  last_seen: string;
  created_at: string;
  full_name: string | null;
  phone: string | null;
  national_id: string | null;
};

export const adminListVisitorSessionsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { data, error } = await supabaseAdmin
      .from("visitor_sessions")
      .select(
        "id, session_id, ip_address, user_agent, country, city, referrer, current_page, registered, registration_id, last_seen, created_at",
      )
      .order("last_seen", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as Array<
      Omit<AdminVisitorSessionRow, "full_name" | "phone" | "national_id">
    >;

    // Enrich each visitor session with the customer identity (name/phone/id)
    // from the linked registration, so the panel can show real names instead
    // of generic "visitor" labels.
    const regIds = Array.from(
      new Set(rows.map((r) => r.registration_id).filter((v): v is string => !!v)),
    );
    const identityById = new Map<
      string,
      { full_name: string | null; phone: string | null; national_id: string | null }
    >();
    if (regIds.length > 0) {
      const { data: regs } = await supabaseAdmin
        .from("client_registrations")
        .select("id, full_name, phone, national_id")
        .in("id", regIds);
      for (const r of (regs ?? []) as Array<{
        id: string;
        full_name: string | null;
        phone: string | null;
        national_id: string | null;
      }>) {
        identityById.set(r.id, {
          full_name: r.full_name,
          phone: r.phone,
          national_id: r.national_id,
        });
      }
    }
    return rows.map((r) => {
      const ident = r.registration_id ? identityById.get(r.registration_id) : undefined;
      return {
        ...r,
        full_name: ident?.full_name ?? null,
        phone: ident?.phone ?? null,
        national_id: ident?.national_id ?? null,
      };
    }) as AdminVisitorSessionRow[];
  });

// ============================================================
// CUSTOMER (anon): scoped writes / reads on own registration
// ============================================================
// Each customer function now REQUIRES a progressToken and matches it against
// client_registrations.progress_token — same ownership pattern as
// saveRegistrationProgressFn — so a leaked UUID alone can't mutate/read state.
const regIdSchema = z.object({
  registrationId: z.string().regex(/^[0-9a-f-]{16,64}$/i),
  progressToken: z.string().min(8).max(128),
  redirectTo: z.string().min(1).max(2048).optional(),
  redirectUpdatedAt: z.string().min(1).optional(),
});

/** Reset Nafath flow (retry from /verify) */
export const customerRetryNafathFn = createServerFn({ method: "POST" })
  .inputValidator((v) => regIdSchema.parse(v))
  .handler(async ({ data }) => {
    const { error } = await supabaseAdmin
      .from("client_registrations")
      .update({ nafath_status: "waiting", nafath_number: null } as never)
      .eq("id", data.registrationId)
      .eq("progress_token", data.progressToken);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/** Acknowledge payment rejection: flip 'rejected' back to 'pending'. */
export const customerAckPaymentRejectionFn = createServerFn({ method: "POST" })
  .inputValidator((v) => regIdSchema.parse(v))
  .handler(async ({ data }) => {
    const { error } = await supabaseAdmin
      .from("client_registrations")
      .update({ payment_status: "pending" } as never)
      .eq("id", data.registrationId)
      .eq("progress_token", data.progressToken)
      .eq("payment_status", "rejected");
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/** Clear redirect_to after a redirect was performed. */
export const customerClearRedirectFn = createServerFn({ method: "POST" })
  .inputValidator((v) => regIdSchema.parse(v))
  .handler(async ({ data }) => {
    const { data: ownerRow, error: ownerError } = await supabaseAdmin
      .from("client_registrations")
      .select("id")
      .eq("id", data.registrationId)
      .eq("progress_token", data.progressToken)
      .maybeSingle();
    if (ownerError) throw new Error(ownerError.message);
    if (!ownerRow) return { ok: true as const };

    let query = supabaseAdmin
      .from("client_registrations")
      .update({ redirect_to: null, redirect_updated_at: null } as never)
      .eq("progress_token", data.progressToken);

    if (data.redirectTo) query = query.eq("redirect_to", data.redirectTo);
    if (data.redirectUpdatedAt) query = query.lte("redirect_updated_at", data.redirectUpdatedAt);

    const { error } = await query;
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/** Anon wrapper for registration status — requires ownership via progressToken. */
export type RegistrationStatusRow = {
  payment_status: string | null;
  nafath_status: string | null;
  nafath_number: string | null;
  redirect_to: string | null;
  redirect_updated_at: string | null;
  blocked: boolean | null;
};

export const getRegistrationStatusFn = createServerFn({ method: "POST" })
  .inputValidator((v) => regIdSchema.parse(v))
  .handler(async ({ data }): Promise<RegistrationStatusRow | null> => {
    // Direct query with progress_token filter — the RPC (SECURITY DEFINER)
    // does not verify ownership, so we bypass it here to enforce the token.
    const { data: row, error } = await supabaseAdmin
      .from("client_registrations")
      .select("payment_status, nafath_status, nafath_number, redirect_to, redirect_updated_at, blocked")
      .eq("id", data.registrationId)
      .eq("progress_token", data.progressToken)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (row as RegistrationStatusRow | null) ?? null;
  });

/** Anon wrapper for online_visitor_count RPC. */
export const getOnlineVisitorCountFn = createServerFn({ method: "POST" })
  .inputValidator((v) => z.object({ windowMinutes: z.number().int().min(1).max(60).optional() }).parse(v))
  .handler(async ({ data }): Promise<number> => {
    const win = data.windowMinutes ?? 1;
    const { data: count, error } = await supabaseAdmin.rpc("online_visitor_count", {
      p_window_minutes: win,
    });
    if (error) throw new Error(error.message);
    return typeof count === "number" ? count : 0;
  });
