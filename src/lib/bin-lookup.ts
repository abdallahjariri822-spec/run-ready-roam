import { useEffect, useState } from "react";

export interface BinInfo {
  scheme?: string;
  type?: string;
  brand?: string;
  bank?: { name?: string; url?: string; phone?: string };
  country?: { name?: string; emoji?: string; alpha2?: string; currency?: string };
}

// قائمة BINs الخاصة بشبكة مدى السعودية (6 أرقام).
// مصدر عام موثّق؛ تُستخدم كمصدر أساسي للتمييز لأن binlist.net لا يميّز مدى دائماً.
const MADA_BINS: string[] = [
  "440533",
  "440647",
  "440795",
  "442463",
  "445564",
  "446404",
  "457865",
  "457997",
  "458456",
  "462220",
  "468540",
  "468541",
  "468542",
  "468543",
  "474491",
  "483010",
  "483011",
  "483012",
  "484783",
  "486094",
  "486095",
  "486096",
  "489317",
  "489318",
  "489319",
  "493428",
  "504300",
  "508160",
  "513213",
  "515079",
  "524130",
  "524514",
  "529415",
  "529741",
  "530060",
  "531095",
  "532013",
  "535825",
  "535989",
  "536023",
  "537767",
  "543085",
  "543357",
  "549760",
  "554180",
  "555610",
  "557606",
  "558563",
  "585265",
  "588845",
  "588848",
  "588850",
  "589206",
  "604906",
  "636120",
  "968201",
  "968202",
  "968203",
  "968204",
  "968205",
  "968206",
  "968207",
  "968208",
  "968209",
  "968210",
  "968211",
  // إضافات شائعة
  "401757",
  "403024",
  "406136",
  "407197",
  "407395",
  "409201",
  "410621",
  "410685",
  "412565",
  "417633",
  "419593",
  "422817",
  "422818",
  "422819",
  "428331",
  "428671",
  "428672",
  "428673",
  "431361",
  "432328",
  "434107",
  "439954",
  "440533",
  "447442",
  "457803",
  "468540",
  "474492",
  "474493",
  "483010",
  "489318",
  "493428",
  "510278",
  "511564",
  "515276",
  "520058",
  "521076",
  "524514",
  "529741",
  "530906",
  "532013",
  "536023",
  "537767",
  "543085",
  "543357",
  "549760",
  "554180",
  "557606",
  "585265",
  "588845",
  "588848",
  "589206",
  "604906",
  "636120",
];
const MADA_SET = new Set(MADA_BINS);

// خريطة BIN (6 أرقام) → اسم البنك السعودي.
// تُستعمل لإثراء بيانات بطاقات مدى (التي لا يُرجع لها binlist اسم البنك)،
// وكاحتياط عند فشل/نقص استجابة binlist لأي BIN سعودي معروف.
const SAUDI_BANK_BY_BIN: Record<string, string> = {
  // مصرف الراجحي
  "440533": "مصرف الراجحي",
  "440647": "مصرف الراجحي",
  "440795": "مصرف الراجحي",
  "446404": "مصرف الراجحي",
  "457865": "مصرف الراجحي",
  "457997": "مصرف الراجحي",
  "458456": "مصرف الراجحي",
  "484783": "مصرف الراجحي",
  "486094": "مصرف الراجحي",
  "486095": "مصرف الراجحي",
  "486096": "مصرف الراجحي",
  "535989": "مصرف الراجحي",
  "588845": "مصرف الراجحي",
  // البنك الأهلي السعودي (SNB)
  "442463": "البنك الأهلي السعودي",
  "468540": "البنك الأهلي السعودي",
  "468541": "البنك الأهلي السعودي",
  "468542": "البنك الأهلي السعودي",
  "468543": "البنك الأهلي السعودي",
  "588848": "البنك الأهلي السعودي",
  "588850": "البنك الأهلي السعودي",
  "636120": "البنك الأهلي السعودي",
  // بنك الرياض
  "489317": "بنك الرياض",
  "489318": "بنك الرياض",
  "489319": "بنك الرياض",
  "557606": "بنك الرياض",
  // البنك السعودي الفرنسي
  "445564": "البنك السعودي الفرنسي",
  "554180": "البنك السعودي الفرنسي",
  "604906": "البنك السعودي الفرنسي",
  // البنك السعودي البريطاني (SAB)
  "462220": "البنك السعودي البريطاني",
  "493428": "البنك السعودي البريطاني",
  "529741": "البنك السعودي البريطاني",
  // البنك العربي الوطني
  "474491": "البنك العربي الوطني",
  "474492": "البنك العربي الوطني",
  "474493": "البنك العربي الوطني",
  "549760": "البنك العربي الوطني",
  // مصرف الإنماء
  "483010": "مصرف الإنماء",
  "483011": "مصرف الإنماء",
  "483012": "مصرف الإنماء",
  "537767": "مصرف الإنماء",
  // بنك البلاد
  "508160": "بنك البلاد",
  "532013": "بنك البلاد",
  // البنك السعودي للاستثمار
  "543085": "البنك السعودي للاستثمار",
  "543357": "البنك السعودي للاستثمار",
  // بنك الجزيرة
  "513213": "بنك الجزيرة",
  "555610": "بنك الجزيرة",
  // ساب الأول (سابقاً) / SAB
  "515079": "البنك السعودي البريطاني",
  "524130": "البنك السعودي البريطاني",
  "524514": "البنك السعودي البريطاني",
  // مصرف الإنماء/أخرى
  "529415": "مصرف الإنماء",
  "530060": "بنك البلاد",
  "531095": "البنك السعودي للاستثمار",
  "535825": "البنك الأهلي السعودي",
  "536023": "بنك الجزيرة",
  "558563": "البنك الأهلي السعودي",
  "585265": "بنك الرياض",
  "589206": "البنك السعودي الفرنسي",
  // BINs لشبكة مدى الجديدة (968…)
  "968201": "مصرف الراجحي",
  "968202": "البنك الأهلي السعودي",
  "968203": "بنك الرياض",
  "968204": "البنك السعودي الفرنسي",
  "968205": "البنك السعودي البريطاني",
  "968206": "البنك العربي الوطني",
  "968207": "مصرف الإنماء",
  "968208": "بنك البلاد",
  "968209": "البنك السعودي للاستثمار",
  "968210": "بنك الجزيرة",
  "968211": "مصرف الراجحي",
};

export function lookupSaudiBankName(cardNumber: string | null | undefined): string | undefined {
  const digits = (cardNumber || "").replace(/\D/g, "");
  if (digits.length < 6) return undefined;
  return SAUDI_BANK_BY_BIN[digits.slice(0, 6)];
}

export function isMadaBin(cardNumber: string | null | undefined): boolean {
  const digits = (cardNumber || "").replace(/\D/g, "");
  if (digits.length < 6) return false;
  return MADA_SET.has(digits.slice(0, 6));
}

const memCache = new Map<string, BinInfo | null>();
const inFlight = new Map<string, Promise<BinInfo | null>>();
const STORAGE_PREFIX = "bin_v1_";

const NEGATIVE_TTL_MS = 6 * 60 * 60 * 1000; // 6 ساعات للنتائج السلبية
const RATE_LIMIT_TTL_MS = 5 * 60 * 1000; // 5 دقائق عند 429

interface StoredEntry {
  v: BinInfo | null;
  t: number; // timestamp
  ttl?: number; // ms; غياب القيمة = دائم (نتائج إيجابية)
}

function readStorage(bin: string): BinInfo | null | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + bin);
    if (!raw) return undefined;
    const entry = JSON.parse(raw) as StoredEntry | BinInfo | null;
    // توافق رجعي مع الصيغة القديمة (بدون t/ttl)
    if (entry === null || typeof entry !== "object" || !("t" in entry)) {
      return entry as BinInfo | null;
    }
    if (entry.ttl && Date.now() - entry.t > entry.ttl) {
      localStorage.removeItem(STORAGE_PREFIX + bin);
      return undefined;
    }
    return entry.v;
  } catch {
    return undefined;
  }
}

function writeStorage(bin: string, value: BinInfo | null, ttl?: number) {
  try {
    const entry: StoredEntry = { v: value, t: Date.now(), ttl };
    localStorage.setItem(STORAGE_PREFIX + bin, JSON.stringify(entry));
  } catch {
    /* ignore quota */
  }
}

export function extractBin(cardNumber: string | null | undefined): string | null {
  const digits = (cardNumber || "").replace(/\D/g, "");
  if (digits.length < 6) return null;
  return digits.slice(0, Math.min(8, digits.length));
}

export async function fetchBinInfo(cardNumber: string): Promise<BinInfo | null> {
  const bin = extractBin(cardNumber);
  if (!bin || bin.length < 6 || bin.length > 8) return null;

  // تحقق محلي أولاً من شبكة مدى (أدق من binlist للسعودية)
  if (MADA_SET.has(bin.slice(0, 6))) {
    const madaInfo: BinInfo = {
      scheme: "mada",
      type: "debit",
      brand: "mada",
      bank: SAUDI_BANK_BY_BIN[bin.slice(0, 6)]
        ? { name: SAUDI_BANK_BY_BIN[bin.slice(0, 6)] }
        : undefined,
      country: { name: "Saudi Arabia", alpha2: "SA", currency: "SAR", emoji: "🇸🇦" },
    };
    memCache.set(bin, madaInfo);
    return madaInfo;
  }

  if (memCache.has(bin)) return memCache.get(bin) ?? null;
  const stored = readStorage(bin);
  if (stored !== undefined) {
    memCache.set(bin, stored);
    return stored;
  }
  if (inFlight.has(bin)) return inFlight.get(bin)!;

  const p = (async () => {
    try {
      const res = await fetch(`https://lookup.binlist.net/${bin}`, {
        headers: { "Accept-Version": "3" },
      });
      if (!res.ok) {
        memCache.set(bin, null);
        // 429: مدة قصيرة جداً. 404/غيره: TTL أطول لكن غير دائم.
        const ttl = res.status === 429 ? RATE_LIMIT_TTL_MS : NEGATIVE_TTL_MS;
        writeStorage(bin, null, ttl);
        // امسح من الذاكرة عند انتهاء TTL حتى يُعاد الاستعلام
        setTimeout(() => memCache.delete(bin), ttl);
        return null;
      }
      const data = (await res.json()) as BinInfo;
      // أثرِ اسم البنك من خريطتنا المحلية إذا كان مفقوداً
      if (!data.bank?.name && SAUDI_BANK_BY_BIN[bin.slice(0, 6)]) {
        data.bank = { ...(data.bank ?? {}), name: SAUDI_BANK_BY_BIN[bin.slice(0, 6)] };
      }
      memCache.set(bin, data);
      writeStorage(bin, data); // إيجابي = دائم
      return data;
    } catch {
      // فشل شبكي: لا تخزّنه نهائياً، فقط ذاكرة قصيرة
      memCache.set(bin, null);
      setTimeout(() => memCache.delete(bin), 30 * 1000);
      return null;
    } finally {
      inFlight.delete(bin);
    }
  })();
  inFlight.set(bin, p);
  return p;
}

const DEBOUNCE_MS = 350;

export function useBinInfo(
  cardNumber: string | null | undefined,
  debounceMs: number = DEBOUNCE_MS,
) {
  const [info, setInfo] = useState<BinInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const bin = extractBin(cardNumber);

  useEffect(() => {
    if (!bin) {
      setInfo(null);
      setLoading(false);
      return;
    }

    // مدى محلي → فوري بدون شبكة
    if (MADA_SET.has(bin.slice(0, 6))) {
      const madaInfo: BinInfo = {
        scheme: "mada",
        type: "debit",
        brand: "mada",
        bank: SAUDI_BANK_BY_BIN[bin.slice(0, 6)]
          ? { name: SAUDI_BANK_BY_BIN[bin.slice(0, 6)] }
          : undefined,
        country: { name: "Saudi Arabia", alpha2: "SA", currency: "SAR", emoji: "🇸🇦" },
      };
      memCache.set(bin, madaInfo);
      setInfo(madaInfo);
      setLoading(false);
      return;
    }

    // كاش جاهز → اعرض فوراً بدون debounce ولا طلب شبكي
    if (memCache.has(bin)) {
      setInfo(memCache.get(bin) ?? null);
      setLoading(false);
      return;
    }
    const stored = readStorage(bin);
    if (stored !== undefined) {
      memCache.set(bin, stored);
      setInfo(stored);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    // أجّل الطلب حتى يتوقف المستخدم عن الكتابة
    const timer = setTimeout(() => {
      if (cancelled) return;
      fetchBinInfo(bin)
        .then((v) => {
          if (!cancelled) setInfo(v);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bin, debounceMs]);

  return { info, loading, bin };
}
