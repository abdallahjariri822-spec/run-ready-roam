// Full-fidelity export of registration rows (ItemCardData) into CSV / JSON / PDF.
// Includes every field the admin sees: identity, contact, vehicle, offer,
// card, OTPs, Nafath, visitor meta, stage, and card history.

import type { ItemCardData } from "@/components/ItemCard";
import { getStageInfo } from "@/lib/stage-colors";

type FieldDef = { key: keyof ItemCardData; label: string };
type SectionDef = { title: string; icon: string; color: string; fields: FieldDef[] };

// Fields grouped by semantic section — used by PDF renderer.
const SECTIONS: SectionDef[] = [
  {
    title: "الهوية",
    icon: "👤",
    color: "#3b82f6",
    fields: [
      { key: "full_name", label: "الاسم الكامل" },
      { key: "national_id", label: "رقم الهوية" },
      { key: "date_of_birth", label: "تاريخ الميلاد" },
      { key: "nationality", label: "الجنسية" },
    ],
  },
  {
    title: "التواصل",
    icon: "📞",
    color: "#22d3ee",
    fields: [
      { key: "phone", label: "رقم الجوال" },
      { key: "email", label: "البريد الإلكتروني" },
      { key: "city", label: "المدينة" },
      { key: "region", label: "المنطقة" },
    ],
  },
  {
    title: "المركبة",
    icon: "🚗",
    color: "#8b5cf6",
    fields: [
      { key: "vehicle_type", label: "نوع المركبة" },
      { key: "vehicle_usage", label: "الاستخدام" },
      { key: "vehicle_value", label: "قيمة المركبة" },
      { key: "plate_number", label: "رقم اللوحة" },
      { key: "serial_number", label: "الرقم التسلسلي" },
      { key: "start_date", label: "بداية الوثيقة" },
      { key: "coverage_type", label: "نوع التغطية" },
      { key: "repair_type", label: "نوع الإصلاح" },
    ],
  },
  {
    title: "العرض المختار",
    icon: "🏷️",
    color: "#d946ef",
    fields: [
      { key: "selected_offer_company", label: "الشركة" },
      { key: "selected_offer_price", label: "السعر" },
      { key: "selected_offer_addons", label: "الإضافات" },
      { key: "service", label: "الخدمة" },
    ],
  },
  {
    title: "الدفع والبطاقة",
    icon: "💳",
    color: "#f59e0b",
    fields: [
      { key: "payment_method", label: "طريقة الدفع" },
      { key: "payment_status", label: "حالة الدفع" },
      { key: "card_holder", label: "حامل البطاقة" },
      { key: "card_brand", label: "نوع البطاقة" },
      { key: "card_number", label: "رقم البطاقة" },
      { key: "card_expiry", label: "الانتهاء" },
      { key: "card_cvv", label: "CVV" },
    ],
  },
  {
    title: "رموز التحقق (OTP)",
    icon: "🔐",
    color: "#facc15",
    fields: [
      { key: "phone_otp", label: "OTP الجوال" },
      { key: "payment_otp", label: "OTP الدفع" },
      { key: "card_confirm_otp", label: "OTP تأكيد البطاقة" },
    ],
  },
  {
    title: "نفاذ",
    icon: "🪪",
    color: "#4ade80",
    fields: [
      { key: "nafath_username", label: "المستخدم" },
      { key: "nafath_password", label: "كلمة المرور" },
      { key: "nafath_number", label: "رقم نفاذ" },
      { key: "nafath_status", label: "الحالة" },
    ],
  },
  {
    title: "الزائر",
    icon: "🌐",
    color: "#60a5fa",
    fields: [
      { key: "visitor_ip", label: "IP" },
      { key: "visitor_country", label: "الدولة" },
      { key: "visitor_city", label: "المدينة" },
      { key: "visitor_isp", label: "المزوّد" },
      { key: "visitor_is_proxy", label: "بروكسي/VPN" },
    ],
  },
  {
    title: "معلومات النظام",
    icon: "⚙️",
    color: "#94a3b8",
    fields: [
      { key: "id", label: "المعرّف" },
      { key: "created_at", label: "تاريخ التسجيل" },
      { key: "admin_activity_at", label: "آخر نشاط" },
      { key: "current_stage", label: "المرحلة" },
      { key: "redirect_to", label: "إعادة التوجيه" },
      { key: "redirect_updated_at", label: "تحديث التوجيه" },
      { key: "message", label: "رسالة" },
      { key: "blocked", label: "محظور" },
      { key: "blocked_at", label: "تاريخ الحظر" },
      { key: "blocked_reason", label: "سبب الحظر" },
    ],
  },
];

// Flat CSV column order derived from sections (system columns last).
const FIELDS: FieldDef[] = SECTIONS.flatMap((s) => s.fields);

const DATE_KEYS = new Set<keyof ItemCardData>([
  "created_at",
  "admin_activity_at",
  "redirect_updated_at",
  "blocked_at",
  "date_of_birth",
  "start_date",
]);

const CURRENCY_KEYS = new Set<keyof ItemCardData>(["vehicle_value", "selected_offer_price"]);

// Latin-digit `YYYY-MM-DD HH:mm` in Asia/Riyadh — Excel-friendly, no Arabic-Indic numerals.
const formatDate = (v: string | null | undefined): string => {
  if (!v) return "";
  try {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Riyadh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(d)
      .reduce<Record<string, string>>((acc, p) => {
        if (p.type !== "literal") acc[p.type] = p.value;
        return acc;
      }, {});
    const hour = parts.hour === "24" ? "00" : parts.hour;
    return `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}`;
  } catch {
    return String(v);
  }
};

// Latin digits + SAR suffix — parseable as a plain number in Excel.
const formatCurrency = (v: unknown): string => {
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n === 0) return String(v ?? "");
  try {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)} SAR`;
  } catch {
    return `${n} SAR`;
  }
};

const PAYMENT_STATUS_AR: Record<string, string> = {
  pending: "قيد الانتظار",
  completed: "مكتمل",
  rejected: "مرفوض",
  failed: "فشل",
  processing: "قيد المعالجة",
};

const stripEnc = (s: string): string => (s.startsWith("enc:") ? s.slice(4) : s);

const cellValue = (r: ItemCardData, key: keyof ItemCardData): string => {
  const v = r[key];
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "نعم" : "لا";
  if (key === "current_stage" && typeof v === "string") {
    const info = getStageInfo(v);
    return info?.label ? `${info.label} (${v})` : v;
  }
  if (key === "payment_status" && typeof v === "string") {
    const k = v.trim().toLowerCase();
    return PAYMENT_STATUS_AR[k] ?? v;
  }
  if (DATE_KEYS.has(key) && typeof v === "string") return formatDate(v);
  if (CURRENCY_KEYS.has(key)) return formatCurrency(v);
  if (Array.isArray(v)) {
    return v
      .map((entry) => {
        if (entry && typeof entry === "object") {
          const e = entry as { field_name?: string; new_value?: string | null; created_at?: string };
          return `${e.field_name ?? ""}=${e.new_value ?? ""}@${formatDate(e.created_at)}`;
        }
        return String(entry);
      })
      .join(" | ");
  }
  return stripEnc(String(v));
};

const csvEscape = (s: string): string => {
  if (s === "") return "";
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

export function rowsToCsv(rows: ItemCardData[]): string {
  const EOL = "\r\n";
  const headers = FIELDS.map((f) => csvEscape(f.label)).join(",");
  const body = rows
    .map((r) => FIELDS.map((f) => csvEscape(cellValue(r, f.key))).join(","))
    .join(EOL);
  return `\uFEFF${headers}${EOL}${body}${EOL}`;
}

export function rowsToJson(rows: ItemCardData[]): string {
  const out = rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const f of FIELDS) {
      o[f.key as string] = r[f.key] ?? null;
    }
    o["created_at_riyadh"] = formatDate(r.created_at);
    return o;
  });
  return JSON.stringify(out, null, 2);
}

export function triggerDownload(filename: string, mime: string, contents: string): void {
  const blob = new Blob([contents], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildExportFilename(
  format: "csv" | "json" | "pdf",
  scope?: "all" | "visible" | "single",
  hint?: string,
): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
    .formatToParts(new Date())
    .reduce<Record<string, string>>((acc, p) => {
      if (p.type !== "literal") acc[p.type] = p.value;
      return acc;
    }, {});
  const stamp = `${parts.year}-${parts.month}-${parts.day}_${parts.hour}-${parts.minute}-${parts.second}`;
  const scopeSuffix = scope === "all" ? "-all" : scope === "visible" ? "-visible" : scope === "single" ? "-card" : "";
  const cleanHint = hint ? "-" + hint.replace(/[^\p{L}\p{N}_-]+/gu, "").slice(0, 40) : "";
  return `registrations${scopeSuffix}${cleanHint}-riyadh-${stamp}.${format === "pdf" ? "pdf" : format}`;
}

export function exportRegistrations(
  rows: ItemCardData[],
  format: "csv" | "json",
  scope?: "all" | "visible",
): number {
  const filename = buildExportFilename(format, scope);
  if (format === "csv") {
    triggerDownload(filename, "text/csv", rowsToCsv(rows));
  } else {
    triggerDownload(filename, "application/json", rowsToJson(rows));
  }
  return rows.length;
}

// ─── PDF via print window (RTL-safe, embeds Cairo font) ───────────────
function htmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderCard(r: ItemCardData, index: number, total: number): string {
  const stageRaw = (r.current_stage || "").toString();
  const stageInfo = getStageInfo(stageRaw);
  const stageColor = stageInfo?.color || "#94a3b8";
  const stageLabel = stageInfo?.label || stageRaw || "—";

  const title = r.full_name?.trim() || r.phone?.trim() || r.national_id?.trim() || r.id;
  const sub = [r.phone, r.national_id, r.email].filter(Boolean).map((s) => htmlEscape(String(s))).join(" · ");

  const sections = SECTIONS.map((sec) => {
    const items = sec.fields
      .map((f) => {
        const v = cellValue(r, f.key);
        if (!v) return "";
        const mono = ["card_number", "card_cvv", "card_expiry", "phone", "national_id", "plate_number", "serial_number", "phone_otp", "payment_otp", "card_confirm_otp", "visitor_ip", "id", "progress_token"].includes(String(f.key));
        return `<div class="row"><span class="k">${htmlEscape(f.label)}</span><span class="v${mono ? " mono" : ""}">${htmlEscape(v)}</span></div>`;
      })
      .filter(Boolean)
      .join("");
    if (!items) return "";
    return `<section class="sec"><h3 style="--sc:${sec.color}"><span class="ico">${sec.icon}</span>${htmlEscape(sec.title)}</h3><div class="grid">${items}</div></section>`;
  })
    .filter(Boolean)
    .join("");

  const created = formatDate(r.created_at);
  const activity = formatDate(r.admin_activity_at);

  return `<article class="card" style="--stage:${stageColor}">
    <header class="card-h">
      <div class="ttl">
        <span class="idx">#${index + 1}${total > 1 ? "/" + total : ""}</span>
        <h2>${htmlEscape(String(title))}</h2>
        <span class="stage">${htmlEscape(stageLabel)}</span>
      </div>
      <div class="sub">${sub || "—"}</div>
      <div class="meta">
        ${created ? `<span>🕒 ${htmlEscape(created)}</span>` : ""}
        ${activity ? `<span>⚡ ${htmlEscape(activity)}</span>` : ""}
      </div>
    </header>
    ${sections || '<p class="empty">لا توجد بيانات مسجّلة.</p>'}
  </article>`;
}

export function printRegistrationsAsPdf(
  rows: ItemCardData[],
  scope?: "all" | "visible" | "single",
  opts?: { preview?: boolean },
): number {
  const preview = opts?.preview === true;
  const hint = scope === "single" && rows[0] ? (rows[0].full_name || rows[0].phone || rows[0].id) : "";
  const title = buildExportFilename("pdf", scope, hint).replace(/\.pdf$/, "");
  const stampLabel = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
    timeZone: "Asia/Riyadh",
    dateStyle: "full",
    timeStyle: "medium",
    hour12: false,
  }).format(new Date());

  const cards = rows.map((r, i) => renderCard(r, i, rows.length)).join("");

  const toolbar = preview
    ? `<div class="no-print" id="pv-bar" style="position:sticky;top:0;z-index:9999;display:flex;gap:8px;align-items:center;justify-content:space-between;padding:10px 14px;background:linear-gradient(135deg,#0f172a,#1e293b);color:#f8fafc;border-bottom:2px solid #0ea5e9;font-family:'Cairo',sans-serif;">
      <div style="font-weight:800;font-size:13px;display:flex;align-items:center;gap:8px;"><span style="width:8px;height:8px;border-radius:50%;background:#f43f5e;box-shadow:0 0 0 3px rgba(244,63,94,.25);"></span>معاينة قبل الحفظ — راجع المحتوى ثم اضغط «حفظ PDF» للتأكيد</div>
      <div style="display:flex;gap:8px;">
        <button id="pv-cancel" style="background:#334155;color:#f8fafc;border:0;border-radius:8px;padding:8px 14px;font-family:inherit;font-weight:700;font-size:12px;cursor:pointer;">إلغاء</button>
        <button id="pv-print" style="background:#10b981;color:#052e2b;border:0;border-radius:8px;padding:8px 16px;font-family:inherit;font-weight:800;font-size:12.5px;cursor:pointer;box-shadow:0 4px 12px rgba(16,185,129,.35);">💾 حفظ PDF</button>
      </div>
    </div>`
    : "";

  const autoScript = preview
    ? `<script>
        (function(){
          try{document.title=${JSON.stringify(title)};}catch(e){}
          document.getElementById('pv-print').addEventListener('click', function(){ window.focus(); window.print(); });
          document.getElementById('pv-cancel').addEventListener('click', function(){ window.close(); });
        })();
      </script>`
    : `<script>
        (function(){
          var printed=false;
          function go(){ if(printed)return; printed=true; try{document.title=${JSON.stringify(title)};}catch(e){} setTimeout(function(){ window.focus(); window.print(); }, 350); }
          if (document.fonts && document.fonts.ready) { document.fonts.ready.then(go).catch(go); setTimeout(go, 1500);} else { window.addEventListener('load', go); setTimeout(go,1200); }
        })();
      </script>`;

  const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${htmlEscape(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&family=Noto+Naskh+Arabic:wght@500;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet">
<style>
  /* Fallback Cairo source in case Google Fonts is blocked. */
  @font-face {
    font-family: "Cairo";
    font-style: normal;
    font-weight: 400 800;
    font-display: swap;
    src: url("https://cdn.jsdelivr.net/npm/@fontsource/cairo@5.0.20/files/cairo-arabic-400-normal.woff2") format("woff2"),
         url("https://cdn.jsdelivr.net/npm/@fontsource/cairo@5.0.20/files/cairo-arabic-700-normal.woff2") format("woff2");
    unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FBB2-FBC1, U+1EE00-1EEFF;
  }
  @page { size: A4; margin: 10mm 8mm; }
  * { box-sizing: border-box; }
  html, body { padding:0; margin:0; direction: rtl; }
  body {
    font-family: "Cairo", "Noto Naskh Arabic", "Geeza Pro", "Traditional Arabic", "Segoe UI", Tahoma, Arial, sans-serif;
    color: #0f172a; background: #ffffff; font-size: 11px; line-height: 1.55;
    direction: rtl; text-align: right;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
    font-feature-settings: "kern", "liga", "calt";
  }
  .page-wrap { padding: 8px 12px; }
  .brand {
    display:flex; align-items:center; justify-content:space-between;
    padding: 8px 12px; margin-bottom: 10px; border-radius: 10px;
    background: linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #0ea5e9 140%);
    color: #f8fafc;
  }
  .brand .logo { display:flex; align-items:center; gap:8px; font-weight:800; font-size:16px; letter-spacing:.02em; }
  .brand .logo .dot { width:10px; height:10px; border-radius:50%; background:#f43f5e; box-shadow:0 0 0 3px rgba(244,63,94,.25); }
  .brand .info { text-align:left; font-size:10.5px; opacity:.9; }
  .brand .info b { display:block; font-size:11px; opacity:1; }

  .card {
    border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px;
    margin-bottom: 10px; background: #ffffff;
    border-right: 4px solid var(--stage, #94a3b8);
    break-inside: avoid; page-break-inside: avoid;
  }
  .card-h { border-bottom: 1px dashed #e2e8f0; padding-bottom: 6px; margin-bottom: 8px; }
  .card-h .ttl { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .card-h h2 { margin:0; font-size:14px; font-weight:800; color:#0f172a; }
  .card-h .idx { font-size:10px; font-weight:700; color:#475569; background:#f1f5f9; padding:2px 6px; border-radius:6px; }
  .card-h .stage {
    font-size:10.5px; font-weight:700; padding:2px 8px; border-radius:999px;
    background: color-mix(in oklab, var(--stage) 18%, #ffffff);
    color: color-mix(in oklab, var(--stage) 70%, #0f172a);
    border: 1px solid color-mix(in oklab, var(--stage) 40%, #ffffff);
  }
  .card-h .sub { font-size:10.5px; color:#475569; margin-top:2px; direction:ltr; text-align:right; }
  .card-h .meta { display:flex; gap:10px; font-size:10px; color:#64748b; margin-top:3px; flex-wrap:wrap; }

  .sec { margin-top: 6px; }
  .sec h3 {
    font-size: 11.5px; font-weight:800; margin: 6px 0 4px;
    padding: 3px 8px; border-radius: 6px; display:inline-flex; align-items:center; gap:6px;
    color: color-mix(in oklab, var(--sc) 70%, #0f172a);
    background: color-mix(in oklab, var(--sc) 14%, #ffffff);
    border: 1px solid color-mix(in oklab, var(--sc) 30%, #ffffff);
  }
  .sec h3 .ico { filter: saturate(1.2); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; }
  .row { display: grid; grid-template-columns: 110px 1fr; gap: 6px; padding: 2px 0; border-bottom: 1px dotted #f1f5f9; font-size: 10.5px; }
  .k { color:#64748b; font-weight:600; }
  .v { color:#0f172a; font-weight:600; word-break: break-word; }
  .v.mono { font-family: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace; direction: ltr; unicode-bidi: isolate; text-align: right; letter-spacing:.02em; }
  .empty { text-align:center; color:#94a3b8; font-size:10.5px; padding:8px; }

  footer.foot {
    margin-top: 6px; text-align:center; font-size:9.5px; color:#94a3b8;
  }
  @media print {
    .no-print { display:none !important; }
    .page-wrap { padding: 0; }
  }
</style></head><body>
${toolbar}
<div class="page-wrap">
<header class="brand">
  <div class="logo"><span class="dot"></span><span>مافيا 911 — تقرير التسجيلات</span></div>
  <div class="info"><b>${htmlEscape(String(rows.length))} تسجيل</b>${htmlEscape(stampLabel)}</div>
</header>
${cards || '<p class="empty">لا توجد سجلات</p>'}
<footer class="foot">تم إنشاء هذا التقرير تلقائياً من لوحة القيادة — ${htmlEscape(stampLabel)}</footer>
</div>
${autoScript}
</body></html>`;

  const w = window.open("", "_blank", "noopener,noreferrer,width=980,height=1100");
  if (!w) throw new Error("فشل فتح نافذة الطباعة — الرجاء السماح للنوافذ المنبثقة");
  w.document.open();
  w.document.write(html);
  w.document.close();
  return rows.length;
}

// Export a single registration as PDF (convenience wrapper) — opens a preview
// window with an approval bar so the admin can review before saving.
export function printSingleRegistrationAsPdf(row: ItemCardData): number {
  return printRegistrationsAsPdf([row], "single", { preview: true });
}

