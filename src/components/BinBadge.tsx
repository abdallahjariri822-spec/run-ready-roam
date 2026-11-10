import { useBinInfo } from "@/lib/bin-lookup";
import { Building2, Globe } from "lucide-react";

interface Props {
  cardNumber: string | null | undefined;
  variant?: "compact" | "full";
}

// أسماء الدول بالعربية بحسب ISO 3166-1 alpha-2
const COUNTRY_AR: Record<string, string> = {
  // الخليج العربي
  SA: "المملكة العربية السعودية",
  AE: "الإمارات العربية المتحدة",
  KW: "الكويت",
  QA: "قطر",
  BH: "البحرين",
  OM: "سلطنة عُمان",
  YE: "اليمن",
  // المشرق العربي
  JO: "الأردن",
  LB: "لبنان",
  SY: "سوريا",
  IQ: "العراق",
  PS: "فلسطين",
  // شمال أفريقيا
  EG: "مصر",
  SD: "السودان",
  LY: "ليبيا",
  TN: "تونس",
  DZ: "الجزائر",
  MA: "المغرب",
  MR: "موريتانيا",
  // أفريقيا
  SO: "الصومال",
  DJ: "جيبوتي",
  KM: "جزر القمر",
  ZA: "جنوب أفريقيا",
  NG: "نيجيريا",
  KE: "كينيا",
  ET: "إثيوبيا",
  GH: "غانا",
  TZ: "تنزانيا",
  UG: "أوغندا",
  // آسيا
  TR: "تركيا",
  IR: "إيران",
  IN: "الهند",
  PK: "باكستان",
  BD: "بنغلاديش",
  AF: "أفغانستان",
  LK: "سريلانكا",
  NP: "نيبال",
  PH: "الفلبين",
  ID: "إندونيسيا",
  MY: "ماليزيا",
  SG: "سنغافورة",
  TH: "تايلاند",
  VN: "فيتنام",
  KH: "كمبوديا",
  LA: "لاوس",
  MM: "ميانمار",
  CN: "الصين",
  HK: "هونغ كونغ",
  TW: "تايوان",
  JP: "اليابان",
  KR: "كوريا الجنوبية",
  KP: "كوريا الشمالية",
  MN: "منغوليا",
  KZ: "كازاخستان",
  UZ: "أوزبكستان",
  TM: "تركمانستان",
  KG: "قيرغيزستان",
  TJ: "طاجيكستان",
  AZ: "أذربيجان",
  AM: "أرمينيا",
  GE: "جورجيا",
  IL: "إسرائيل",
  CY: "قبرص",
  // أوروبا
  GB: "المملكة المتحدة",
  IE: "أيرلندا",
  FR: "فرنسا",
  DE: "ألمانيا",
  IT: "إيطاليا",
  ES: "إسبانيا",
  PT: "البرتغال",
  NL: "هولندا",
  BE: "بلجيكا",
  LU: "لوكسمبورغ",
  CH: "سويسرا",
  AT: "النمسا",
  SE: "السويد",
  NO: "النرويج",
  FI: "فنلندا",
  DK: "الدنمارك",
  IS: "آيسلندا",
  PL: "بولندا",
  CZ: "التشيك",
  SK: "سلوفاكيا",
  HU: "المجر",
  RO: "رومانيا",
  BG: "بلغاريا",
  GR: "اليونان",
  RS: "صربيا",
  HR: "كرواتيا",
  SI: "سلوفينيا",
  BA: "البوسنة والهرسك",
  MK: "مقدونيا الشمالية",
  AL: "ألبانيا",
  ME: "الجبل الأسود",
  XK: "كوسوفو",
  UA: "أوكرانيا",
  BY: "بيلاروسيا",
  MD: "مولدوفا",
  RU: "روسيا",
  EE: "إستونيا",
  LV: "لاتفيا",
  LT: "ليتوانيا",
  MT: "مالطا",
  // الأمريكيتان
  US: "الولايات المتحدة",
  CA: "كندا",
  MX: "المكسيك",
  BR: "البرازيل",
  AR: "الأرجنتين",
  CL: "تشيلي",
  CO: "كولومبيا",
  PE: "بيرو",
  VE: "فنزويلا",
  EC: "الإكوادور",
  UY: "أوروغواي",
  PY: "باراغواي",
  BO: "بوليفيا",
  CR: "كوستاريكا",
  PA: "بنما",
  DO: "جمهورية الدومينيكان",
  CU: "كوبا",
  GT: "غواتيمالا",
  HN: "هندوراس",
  SV: "السلفادور",
  NI: "نيكاراغوا",
  // أوقيانوسيا
  AU: "أستراليا",
  NZ: "نيوزيلندا",
  FJ: "فيجي",
  PG: "بابوا غينيا الجديدة",
};

// حل احتياطي عبر Intl.DisplayNames لأي دولة غير مُغطّاة في الخريطة
let intlAr: Intl.DisplayNames | null | undefined;
function getIntlAr(): Intl.DisplayNames | null {
  if (intlAr !== undefined) return intlAr;
  try {
    intlAr =
      typeof Intl !== "undefined" && "DisplayNames" in Intl
        ? new Intl.DisplayNames(["ar"], { type: "region" })
        : null;
  } catch {
    intlAr = null;
  }
  return intlAr;
}

function localizeCountry(alpha2: string | undefined, fallback?: string): string | undefined {
  if (!alpha2) return fallback;
  const code = alpha2.toUpperCase();
  if (COUNTRY_AR[code]) return COUNTRY_AR[code];
  const dn = getIntlAr();
  if (dn) {
    try {
      const name = dn.of(code);
      if (name && name !== code) return name;
    } catch {
      /* ignore */
    }
  }
  return fallback;
}

export function BinBadge({ cardNumber, variant = "full" }: Props) {
  const { info, loading, bin } = useBinInfo(cardNumber);
  if (!bin) return null;

  if (loading && !info) {
    if (variant === "compact") {
      return (
        <span
          className="inline-flex items-center gap-1 animate-pulse"
          aria-busy="true"
          aria-label="جارٍ تحديد البنك..."
        >
          <span className="h-2.5 w-16 rounded" style={{ background: "rgba(148,163,184,0.25)" }} />
          <span className="h-2.5 w-10 rounded" style={{ background: "rgba(148,163,184,0.20)" }} />
        </span>
      );
    }
    return (
      <div
        className="flex flex-wrap items-center gap-1.5 mt-1.5 animate-pulse"
        aria-busy="true"
        aria-label="جارٍ تحديد البنك والدولة..."
      >
        <span
          className="h-4 w-24 rounded"
          style={{ background: "rgba(96,165,250,0.18)", border: "1px solid rgba(96,165,250,0.25)" }}
        />
        <span
          className="h-4 w-20 rounded"
          style={{ background: "rgba(34,197,94,0.18)", border: "1px solid rgba(34,197,94,0.25)" }}
        />
        <span
          className="h-4 w-12 rounded"
          style={{ background: "rgba(251,191,36,0.18)", border: "1px solid rgba(251,191,36,0.25)" }}
        />
      </div>
    );
  }

  if (!info) return null;

  const bank = info.bank?.name;
  const countryAlpha = info.country?.alpha2;
  const countryName = localizeCountry(countryAlpha, info.country?.name);
  const flag = info.country?.emoji;
  const type = info.type ? info.type.toUpperCase() : null;

  if (variant === "compact") {
    const parts: string[] = [];
    if (bank) parts.push(bank);
    if (flag || countryName) parts.push(`${flag || ""} ${countryName || ""}`.trim());
    if (parts.length === 0) return null;
    return (
      <span
        className="text-fs-xs truncate max-w-[180px]"
        style={{ color: "var(--admin-text-muted)" }}
        title={parts.join(" • ")}
      >
        {parts.join(" • ")}
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
      {bank && (
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-fs-xs font-semibold truncate max-w-[180px]"
          style={{
            background: "rgba(96,165,250,0.15)",
            color: "var(--admin-info-text)",
            border: "1px solid rgba(96,165,250,0.30)",
          }}
          title={info.bank?.url ? `${bank} — ${info.bank.url}` : bank}
        >
          <Building2 className="h-2.5 w-2.5 shrink-0" />
          {bank}
        </span>
      )}
      {(flag || countryName) && (
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-fs-xs font-semibold"
          style={{
            background: "rgba(34,197,94,0.15)",
            color: "var(--admin-success-text)",
            border: "1px solid rgba(34,197,94,0.30)",
          }}
        >
          <Globe className="h-2.5 w-2.5 shrink-0" />
          {flag} {countryName}
        </span>
      )}
      {type && (
        <span
          className="px-1.5 py-0.5 rounded text-fs-xs font-bold"
          style={{
            background: "rgba(251,191,36,0.15)",
            color: "var(--admin-warning-text)",
            border: "1px solid rgba(251,191,36,0.30)",
          }}
        >
          {type}
        </span>
      )}
    </div>
  );
}
