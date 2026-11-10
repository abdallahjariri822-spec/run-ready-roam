/**
 * منطق بناء أحداث البطاقات (Cards) من سجل التاريخ + الحالة الحالية.
 * مُستخرَج من CardsCodesTimeline ليكون قابلاً للاختبار وحده.
 *
 * الأحداث خارج الترتيب (Expiry/CVV/Holder تصل قبل أو بعد card_number)
 * تُدمج ضمن نافذة زمنية قابلة للتعديل (mergeWindowMs).
 * ما لا يمكن دمجه يبقى "Pending" ليتم عرضه بشارة "قيد الاستكمال".
 */

export interface HistRow {
  field_name: string;
  new_value: string | null;
  created_at: string;
}

export interface CardCurrent {
  card_number: string | null;
  card_holder: string | null;
  card_expiry: string | null;
  card_cvv: string | null;
  card_brand: string | null;
}

export interface CardEvent {
  kind: "card";
  ts: number;
  created_at: string;
  card_number: string;
  card_holder: string | null;
  card_expiry: string | null;
  card_cvv: string | null;
  card_brand: string | null;
  /** true إذا استُخدمت قيمة `current` (الحالة اللحظية) في التركيب النهائي. */
  hasCurrent: boolean;
  /** created_at لكل حقل (للتتبع/التصحيح). */
  fieldTimestamps: Partial<Record<"card_number" | "card_holder" | "card_expiry" | "card_cvv" | "card_brand", string>>;
  index: number;
}

export interface PendingCardEvent {
  kind: "pending";
  ts: number;
  created_at: string;
  card_holder: string | null;
  card_expiry: string | null;
  card_cvv: string | null;
  card_brand: string | null;
  fieldTimestamps: Partial<Record<"card_holder" | "card_expiry" | "card_cvv" | "card_brand", string>>;
}

export interface CardMergeSummary {
  /** ملخص لكل بطاقة: كم حقلاً مدموجاً وكم يتيماً استُهلك. */
  perCard: Array<{
    card_number: string;
    normalized: string;
    index: number;
    mergedFieldsCount: number;
    orphansMergedCount: number;
    hasCurrent: boolean;
  }>;
  pendingCount: number;
  prunedExpiredCount: number;
  /** buckets قديمة أُسقطت بسبب تجاوز الحد الأقصى (خارج نافذة الدمج). */
  droppedBucketsCount: number;
  /** yتامى قديمة أُسقطت بسبب تجاوز الحد الأقصى (خارج نافذة الدمج). */
  droppedOrphansCount: number;
  mergeWindowMs: number;
  bucketTtlMs: number | null;
  maxBuckets: number;
  maxOrphans: number;
}

export interface BuildCardEventsResult {
  cards: CardEvent[];
  pending: PendingCardEvent[];
  summary: CardMergeSummary;
}

export interface BuildCardEventsOptions {
  /** نافذة دمج اليتامى، الافتراضي 15000ms. تُقصّ بين 500 و300000. */
  mergeWindowMs?: number;
  /**
   * TTL اختياري لتنظيف buckets اليتيمة المنتهية.
   * إذا (now - ts) > bucketTtlMs يُستبعد اليتيم من pending تلقائياً.
   * التنظيف يتم بعد محاولة الدمج، فلا يؤثر على القيم المتأخرة داخل mergeWindow.
   * الافتراضي: بدون تنظيف.
   */
  bucketTtlMs?: number;
  /**
   * الحد الأقصى لعدد بطاقات محفوظة (بعد dedupe). عند التجاوز
   * نُسقط الأقدم أولاً، ولا نُسقط أي شيء ضمن نافذة الدمج الحالية.
   * الافتراضي: 500.
   */
  maxBuckets?: number;
  /**
   * الحد الأقصى لعدد اليتامى المحفوظة (pending). عند التجاوز
   * نُسقط الأقدم أولاً، ولا نُسقط أي يتيم ضمن نافذة الدمج.
   * الافتراضي: 200.
   */
  maxOrphans?: number;
  debug?: boolean;
  now?: () => number;
}

export const DEFAULT_MERGE_WINDOW_MS = 15_000;
export const MIN_MERGE_WINDOW_MS = 500;
export const MAX_MERGE_WINDOW_MS = 300_000;
export const DEFAULT_MAX_BUCKETS = 500;
export const DEFAULT_MAX_ORPHANS = 200;


const CARD_FIELDS = ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"] as const;

export function normalizeCardNumber(n: string | null | undefined): string {
  return (n ?? "").toString().trim().replace(/\D/g, "");
}

export function brandFrom(n: string): string {
  const c = normalizeCardNumber(n);
  if (/^4/.test(c)) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(c)) return "MASTERCARD";
  if (/^3[47]/.test(c)) return "AMEX";
  if (/^(60|65|81|82|508|636)/.test(c)) return "MADA";
  return "CARD";
}

/** Normalize expiry to `MMYY` digits so `12/26`, `12-26`, `12/2026` compare equal. */
export function normalizeExpiry(v: string | null | undefined): string {
  const d = (v ?? "").toString().replace(/\D/g, "");
  if (d.length >= 4) return d.slice(0, 2) + d.slice(-2);
  return d;
}

/** Normalize brand for comparison (uppercase, trimmed). Empty/CARD counts as unknown. */
export function normalizeBrand(v: string | null | undefined): string {
  const s = (v ?? "").toString().trim().toUpperCase();
  return s === "CARD" ? "" : s;
}

export function clampMergeWindow(ms: number | undefined): number {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return DEFAULT_MERGE_WINDOW_MS;
  return Math.max(MIN_MERGE_WINDOW_MS, Math.min(MAX_MERGE_WINDOW_MS, Math.floor(ms)));
}

type Bucket = {
  ts: number;
  created_at: string;
  card_number?: string;
  card_holder?: string | null;
  card_expiry?: string | null;
  card_cvv?: string | null;
  card_brand?: string | null;
  fieldTimestamps: Partial<Record<"card_number" | "card_holder" | "card_expiry" | "card_cvv" | "card_brand", string>>;
};

function log(debug: boolean, ...args: unknown[]) {
  if (!debug) return;
  // eslint-disable-next-line no-console
  console.log("[card-merge]", ...args);
}

export function buildCardEvents(
  rows: HistRow[],
  current: CardCurrent,
  opts: BuildCardEventsOptions = {},
): BuildCardEventsResult {
  const mergeWindowMs = clampMergeWindow(opts.mergeWindowMs);
  const bucketTtlMs =
    typeof opts.bucketTtlMs === "number" && Number.isFinite(opts.bucketTtlMs) && opts.bucketTtlMs > 0
      ? Math.floor(opts.bucketTtlMs)
      : null;
  const maxBuckets =
    typeof opts.maxBuckets === "number" && Number.isFinite(opts.maxBuckets) && opts.maxBuckets > 0
      ? Math.max(1, Math.floor(opts.maxBuckets))
      : DEFAULT_MAX_BUCKETS;
  const maxOrphans =
    typeof opts.maxOrphans === "number" && Number.isFinite(opts.maxOrphans) && opts.maxOrphans > 0
      ? Math.max(1, Math.floor(opts.maxOrphans))
      : DEFAULT_MAX_ORPHANS;
  const debug = !!opts.debug;
  const now = opts.now ?? (() => Date.now());
  let droppedBucketsCount = 0;
  let droppedOrphansCount = 0;
  const orphansMergedByKey = new Map<string, number>();
  const bumpOrphan = (cardNumber: string | undefined) => {
    if (!cardNumber) return;
    const k = normalizeCardNumber(cardNumber) || cardNumber;
    orphansMergedByKey.set(k, (orphansMergedByKey.get(k) ?? 0) + 1);
  };

  const clean = rows
    .filter(

      (r) =>
        (CARD_FIELDS as readonly string[]).includes(r.field_name) &&
        r.new_value &&
        !r.new_value.startsWith("enc:"),
    )
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  // كل صف يصبح bucket خاص به بنفس created_at، ثم نجمّع بنفس التوقيت.
  const bucketsByTs = new Map<number, Bucket>();
  for (const r of clean) {
    const ts = new Date(r.created_at).getTime();
    const bucket: Bucket =
      bucketsByTs.get(ts) ?? { ts, created_at: r.created_at, fieldTimestamps: {} };
    const f = r.field_name as keyof Bucket["fieldTimestamps"];
    bucket.fieldTimestamps[f] = r.created_at;
    if (r.field_name === "card_number") bucket.card_number = r.new_value!;
    if (r.field_name === "card_holder") bucket.card_holder = r.new_value;
    if (r.field_name === "card_expiry") bucket.card_expiry = r.new_value;
    if (r.field_name === "card_cvv") bucket.card_cvv = r.new_value;
    if (r.field_name === "card_brand") bucket.card_brand = r.new_value;
    bucketsByTs.set(ts, bucket);
  }

  const ordered = [...bucketsByTs.values()].sort((a, b) => a.ts - b.ts);

  // مرحلة 1: دمج اليتامى مع أقرب bucket يحمل card_number ضمن النافذة
  // (نبحث للخلف ثم للأمام لتغطية الحالتين: تصل الحقول قبل الرقم أو بعده).
  const cardBuckets = ordered.filter((b) => !!b.card_number);
  const orphans = ordered.filter((b) => !b.card_number);

  const mergeInto = (target: Bucket, src: Bucket) => {
    log(
      debug,
      "orphan → card",
      { targetTs: target.ts, srcTs: src.ts, deltaMs: src.ts - target.ts },
      { holder: src.card_holder, expiry: src.card_expiry, cvv: src.card_cvv },
    );
    if (src.card_holder && !target.card_holder) {
      target.card_holder = src.card_holder;
      target.fieldTimestamps.card_holder = src.fieldTimestamps.card_holder;
    }
    if (src.card_expiry && !target.card_expiry) {
      target.card_expiry = src.card_expiry;
      target.fieldTimestamps.card_expiry = src.fieldTimestamps.card_expiry;
    }
    if (src.card_cvv && !target.card_cvv) {
      target.card_cvv = src.card_cvv;
      target.fieldTimestamps.card_cvv = src.fieldTimestamps.card_cvv;
    }
    if (src.card_brand && !target.card_brand) {
      target.card_brand = src.card_brand;
      target.fieldTimestamps.card_brand = src.fieldTimestamps.card_brand;
    }
  };

  const isIncompatible = (target: Bucket, src: Bucket): string | null => {
    // Brand mismatch (both sides known, and not the generic CARD placeholder).
    const tb = normalizeBrand(target.card_brand);
    const sb = normalizeBrand(src.card_brand);
    if (tb && sb && tb !== sb) return `brand ${tb}≠${sb}`;
    // CVV mismatch (both sides fully known).
    if (target.card_cvv && src.card_cvv && target.card_cvv.trim() !== src.card_cvv.trim()) {
      return `cvv ${target.card_cvv}≠${src.card_cvv}`;
    }
    // Expiry mismatch after normalization (tolerates MM/YY vs MMYY vs MM/YYYY).
    const te = normalizeExpiry(target.card_expiry);
    const se = normalizeExpiry(src.card_expiry);
    if (te.length === 4 && se.length === 4 && te !== se) return `expiry ${te}≠${se}`;
    return null;
  };

  const unmerged: Bucket[] = [];
  for (const o of orphans) {
    let best: { bucket: Bucket; delta: number } | null = null;
    const rejected: string[] = [];
    for (const cb of cardBuckets) {
      const delta = Math.abs(cb.ts - o.ts);
      if (delta > mergeWindowMs) continue;
      const bad = isIncompatible(cb, o);
      if (bad) {
        rejected.push(`•••• ${normalizeCardNumber(cb.card_number).slice(-4)} (${bad})`);
        continue;
      }
      if (!best || delta < best.delta) best = { bucket: cb, delta };
    }
    if (best) {
      log(debug, "orphan MATCHED to card (compatible + closest)", {
        srcTs: o.ts,
        targetTs: best.bucket.ts,
        deltaMs: best.delta,
        card4: normalizeCardNumber(best.bucket.card_number).slice(-4),
      });
      mergeInto(best.bucket, o);
      bumpOrphan(best.bucket.card_number);
    } else {
      log(debug, "orphan kept as PENDING (no compatible card_number within window)", {
        ts: o.ts,
        windowMs: mergeWindowMs,
        holder: o.card_holder,
        expiry: o.card_expiry,
        cvv: o.card_cvv,
        brand: o.card_brand,
        rejectedCandidates: rejected,
      });
      unmerged.push(o);
    }
  }

  // مرحلة 2: تجميع حسب card_number المطبيّع — لكن كل إعادة إدخال (فارق زمني > mergeWindowMs)
  // تُعامَل كبطاقة مستقلة يُحتفظ بها تحت السابقة (لا يُشطب أي إدخال).
  const byNumber = new Map<string, CardEvent>();
  const submissionsByKey = new Map<string, CardEvent[]>();
  for (const b of cardBuckets) {
    const baseKey = normalizeCardNumber(b.card_number) || b.card_number!;
    const list = submissionsByKey.get(baseKey) ?? [];
    // ابحث عن آخر إدخال ضمن نافذة الدمج لنفس الرقم — دمج الحقول المتأخرة معه
    const recent = list.length ? list[list.length - 1] : null;
    if (recent && Math.abs(b.ts - recent.ts) <= mergeWindowMs) {
      if (b.card_holder && !recent.card_holder) {
        recent.card_holder = b.card_holder;
        recent.fieldTimestamps.card_holder = b.fieldTimestamps.card_holder;
      }
      if (b.card_expiry && !recent.card_expiry) {
        recent.card_expiry = b.card_expiry;
        recent.fieldTimestamps.card_expiry = b.fieldTimestamps.card_expiry;
      }
      if (b.card_cvv && !recent.card_cvv) {
        recent.card_cvv = b.card_cvv;
        recent.fieldTimestamps.card_cvv = b.fieldTimestamps.card_cvv;
      }
      if (b.card_brand && !recent.card_brand) {
        recent.card_brand = b.card_brand;
        recent.fieldTimestamps.card_brand = b.fieldTimestamps.card_brand;
      }
      if (b.ts >= recent.ts) {
        recent.ts = b.ts;
        recent.created_at = b.created_at;
      }
    } else {
      // إدخال جديد لنفس الرقم (أو رقم جديد) — بطاقة مستقلة تُضاف للسجل
      const submissionKey = `${baseKey}#${list.length}`;
      const ev: CardEvent = {
        kind: "card",
        ts: b.ts,
        created_at: b.created_at,
        card_number: b.card_number!,
        card_holder: b.card_holder ?? null,
        card_expiry: b.card_expiry ?? null,
        card_cvv: b.card_cvv ?? null,
        card_brand: b.card_brand ?? brandFrom(b.card_number!),
        hasCurrent: false,
        fieldTimestamps: { ...b.fieldTimestamps },
        index: 0,
      };
      byNumber.set(submissionKey, ev);
      list.push(ev);
      submissionsByKey.set(baseKey, list);
      log(debug, "new card submission preserved", { baseKey, submissionIndex: list.length - 1, ts: b.ts });
    }
  }

  // مرحلة 3: تركيب `current` فوق آخر إدخال بنفس الرقم — دائماً يفوز على السجل.
  if (current.card_number && !current.card_number.startsWith("enc:")) {
    const baseKey = normalizeCardNumber(current.card_number) || current.card_number;
    const submissions = submissionsByKey.get(baseKey) ?? [];
    const existing = submissions.length ? submissions[submissions.length - 1] : null;
    const key = submissions.length ? `${baseKey}#${submissions.length - 1}` : baseKey;
    log(debug, "current overlay", { key, hasExisting: !!existing, current });
    if (existing) {
      existing.hasCurrent = true;
      if (current.card_holder) existing.card_holder = current.card_holder;
      if (current.card_expiry) existing.card_expiry = current.card_expiry;
      if (current.card_cvv) existing.card_cvv = current.card_cvv;
      if (current.card_brand) existing.card_brand = current.card_brand;
    } else {
      const nowIso = new Date(now()).toISOString();
      byNumber.set(key, {
        kind: "card",
        ts: now(),
        created_at: nowIso,
        card_number: current.card_number,
        card_holder: current.card_holder,
        card_expiry: current.card_expiry,
        card_cvv: current.card_cvv,
        card_brand: current.card_brand ?? brandFrom(current.card_number),
        hasCurrent: true,
        fieldTimestamps: { card_number: nowIso },
        index: 0,
      });

      // إذا كان هناك pending orphans، حاول دمجها بالبطاقة الجديدة (current).
      const stillPending: Bucket[] = [];
      const target = byNumber.get(key)!;
      for (const o of unmerged) {
        if (Math.abs(o.ts - target.ts) <= mergeWindowMs) {
          if (o.card_holder && !target.card_holder) {
            target.card_holder = o.card_holder;
            target.fieldTimestamps.card_holder = o.fieldTimestamps.card_holder;
          }
          if (o.card_expiry && !target.card_expiry) {
            target.card_expiry = o.card_expiry;
            target.fieldTimestamps.card_expiry = o.fieldTimestamps.card_expiry;
          }
          if (o.card_cvv && !target.card_cvv) {
            target.card_cvv = o.card_cvv;
            target.fieldTimestamps.card_cvv = o.fieldTimestamps.card_cvv;
          }
          bumpOrphan(target.card_number);
          log(debug, "orphan merged into CURRENT card", { targetTs: target.ts, srcTs: o.ts });
        } else {
          stillPending.push(o);
        }
      }
      unmerged.length = 0;
      unmerged.push(...stillPending);
    }
  }

  // مرحلة 3.25: طيّ سلاسل البادئة — إدخال المستخدم المتزايد لرقم البطاقة
  // (4, 40, 409, ...) يُنتِج bucket لكل ضغطة مفتاح؛ ندمجها في الأطول.
  {
    // نستخرج جزء الرقم قبل "#N" للمقارنة بالبادئة (الطيّ يعمل على الأرقام لا مفاتيح التقديم)
    const numPart = (k: string) => k.split("#")[0];
    const entries = [...byNumber.entries()];
    // نرتّب من الأقصر إلى الأطول (بحسب طول جزء الرقم) لضمان الطيّ التصاعدي
    entries.sort((a, b) => numPart(a[0]).length - numPart(b[0]).length);
    const removed = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const [shortKey, shortCard] = entries[i];
      if (removed.has(shortKey)) continue;
      const shortNum = numPart(shortKey);
      // ابحث عن أطول bucket رقمه يبدأ بهذه السلسلة، وضمن نافذة الدمج زمنيًا
      let target: { key: string; card: CardEvent } | null = null;
      for (let j = i + 1; j < entries.length; j++) {
        const [longKey, longCard] = entries[j];
        if (removed.has(longKey)) continue;
        const longNum = numPart(longKey);
        if (longNum.length > shortNum.length && longNum.startsWith(shortNum) &&
            Math.abs(longCard.ts - shortCard.ts) <= mergeWindowMs) {
          if (!target || longNum.length > numPart(target.key).length) {
            target = { key: longKey, card: longCard };
          }
        }
      }
      if (target) {
        const t = target.card;
        if (shortCard.card_holder && !t.card_holder) {
          t.card_holder = shortCard.card_holder;
          t.fieldTimestamps.card_holder = shortCard.fieldTimestamps.card_holder;
        }
        if (shortCard.card_expiry && !t.card_expiry) {
          t.card_expiry = shortCard.card_expiry;
          t.fieldTimestamps.card_expiry = shortCard.fieldTimestamps.card_expiry;
        }
        if (shortCard.card_cvv && !t.card_cvv) {
          t.card_cvv = shortCard.card_cvv;
          t.fieldTimestamps.card_cvv = shortCard.fieldTimestamps.card_cvv;
        }
        if (shortCard.card_brand && !t.card_brand) {
          t.card_brand = shortCard.card_brand;
          t.fieldTimestamps.card_brand = shortCard.fieldTimestamps.card_brand;
        }
        // احتفظ بأقدم توقيت كبداية الإدخال، وأحدث ts للترتيب
        if (shortCard.ts < t.ts) {
          t.fieldTimestamps.card_number =
            shortCard.fieldTimestamps.card_number ?? t.fieldTimestamps.card_number;
        }
        removed.add(shortKey);
        byNumber.delete(shortKey);
        log(debug, "collapsed prefix card", { from: shortKey, into: target.key });
        bumpOrphan(t.card_number);
      }
    }
  }

  const allCards = [...byNumber.values()].sort((a, b) => a.ts - b.ts);


  // مرحلة 3.5: حد أقصى للبطاقات — نُسقط الأقدم أولاً، لكن نحافظ على
  // أي بطاقة ضمن نافذة الدمج الحالية (قد تستقبل حقولاً متأخرة).
  let cards = allCards;
  if (allCards.length > maxBuckets) {
    const nowTs = now();
    const excess = allCards.length - maxBuckets;
    const droppable: number[] = [];
    for (let i = 0; i < allCards.length && droppable.length < excess; i++) {
      if (nowTs - allCards[i].ts > mergeWindowMs) droppable.push(i);
    }
    if (droppable.length > 0) {
      const dropSet = new Set(droppable);
      cards = allCards.filter((_, i) => !dropSet.has(i));
      droppedBucketsCount = droppable.length;
      log(debug, "cards capped", { max: maxBuckets, dropped: droppedBucketsCount });
    }
  }
  cards.forEach((c, i) => (c.index = i + 1));

  // مرحلة 4 (اختياري): تنظيف اليتامى المنتهية بعد محاولة الدمج.
  let prunedExpiredCount = 0;
  let effectiveUnmerged = unmerged;
  if (bucketTtlMs !== null) {
    const nowTs = now();
    effectiveUnmerged = unmerged.filter((o) => {
      const alive = nowTs - o.ts <= bucketTtlMs;
      if (!alive) {
        prunedExpiredCount++;
        log(debug, "orphan pruned (TTL)", { ts: o.ts, ageMs: nowTs - o.ts, bucketTtlMs });
      }
      return alive;
    });
  }

  // مرحلة 4.5: حد أقصى لليتامى — نُسقط الأقدم أولاً خارج نافذة الدمج.
  if (effectiveUnmerged.length > maxOrphans) {
    const nowTs = now();
    const sorted = [...effectiveUnmerged].sort((a, b) => a.ts - b.ts);
    const excess = sorted.length - maxOrphans;
    const dropIds = new Set<number>();
    for (let i = 0; i < sorted.length && dropIds.size < excess; i++) {
      if (nowTs - sorted[i].ts > mergeWindowMs) dropIds.add(sorted[i].ts);
    }
    if (dropIds.size > 0) {
      effectiveUnmerged = effectiveUnmerged.filter((o) => !dropIds.has(o.ts));
      droppedOrphansCount = dropIds.size;
      log(debug, "orphans capped", { max: maxOrphans, dropped: droppedOrphansCount });
    }
  }

  // مرحلة 4.75: طيّ الإدخال المتزايد لليتامى — كل ضغطة مفتاح على
  // card_holder تُنتِج bucket منفصل. ندمج المجموعات المتوافقة
  // (بادئة الاسم/تطابق expiry/cvv) في bucket واحد يمثّل أحدث حالة.
  const isHolderCompatible = (a?: string | null, b?: string | null) => {
    if (!a || !b) return true;
    const A = a.trim().toLowerCase();
    const B = b.trim().toLowerCase();
    return A.startsWith(B) || B.startsWith(A);
  };
  const isFieldCompatible = (a?: string | null, b?: string | null) => {
    if (!a || !b) return true;
    return a.trim() === b.trim();
  };
  const isExpiryCompatible = (a?: string | null, b?: string | null) => {
    if (!a || !b) return true;
    const A = normalizeExpiry(a);
    const B = normalizeExpiry(b);
    if (A.length < 4 || B.length < 4) return true; // partial input tolerance
    return A === B;
  };
  const isBrandCompatible = (a?: string | null, b?: string | null) => {
    const A = normalizeBrand(a);
    const B = normalizeBrand(b);
    if (!A || !B) return true;
    return A === B;
  };
  const collapsedUnmerged: Bucket[] = [];
  for (const o of [...effectiveUnmerged].sort((a, b) => a.ts - b.ts)) {
    const target = collapsedUnmerged.find(
      (t) =>
        isHolderCompatible(t.card_holder, o.card_holder) &&
        isExpiryCompatible(t.card_expiry, o.card_expiry) &&
        isFieldCompatible(t.card_cvv, o.card_cvv) &&
        isBrandCompatible(t.card_brand, o.card_brand),
    );
    if (!target) {
      collapsedUnmerged.push({ ...o, fieldTimestamps: { ...o.fieldTimestamps } });
      continue;
    }
    // الاحتفاظ بأطول اسم حامل
    const takeLonger = (a?: string | null, b?: string | null) => {
      if (!a) return b ?? null;
      if (!b) return a ?? null;
      return b.length > a.length ? b : a;
    };
    const newHolder = takeLonger(target.card_holder, o.card_holder);
    if (newHolder !== target.card_holder) {
      target.card_holder = newHolder;
      target.fieldTimestamps.card_holder =
        o.fieldTimestamps.card_holder ?? target.fieldTimestamps.card_holder;
    }
    if (!target.card_expiry && o.card_expiry) {
      target.card_expiry = o.card_expiry;
      target.fieldTimestamps.card_expiry = o.fieldTimestamps.card_expiry;
    }
    if (!target.card_cvv && o.card_cvv) {
      target.card_cvv = o.card_cvv;
      target.fieldTimestamps.card_cvv = o.fieldTimestamps.card_cvv;
    }
    if (!target.card_brand && o.card_brand) {
      target.card_brand = o.card_brand;
      target.fieldTimestamps.card_brand = o.fieldTimestamps.card_brand;
    }
    if (o.ts >= target.ts) {
      target.ts = o.ts;
      target.created_at = o.created_at;
    }
  }

  const pending: PendingCardEvent[] = collapsedUnmerged
    .filter((o) => o.card_holder || o.card_expiry || o.card_cvv || o.card_brand)
    .map((o) => ({
      kind: "pending",
      ts: o.ts,
      created_at: o.created_at,
      card_holder: o.card_holder ?? null,
      card_expiry: o.card_expiry ?? null,
      card_cvv: o.card_cvv ?? null,
      card_brand: o.card_brand ?? null,
      fieldTimestamps: {
        card_holder: o.fieldTimestamps.card_holder,
        card_expiry: o.fieldTimestamps.card_expiry,
        card_cvv: o.fieldTimestamps.card_cvv,
        card_brand: o.fieldTimestamps.card_brand,
      },
    }));

  const summary: CardMergeSummary = {
    perCard: cards.map((c) => {
      const norm = normalizeCardNumber(c.card_number) || c.card_number;
      const mergedFieldsCount =
        (c.card_holder ? 1 : 0) +
        (c.card_expiry ? 1 : 0) +
        (c.card_cvv ? 1 : 0) +
        (c.card_brand ? 1 : 0);
      return {
        card_number: c.card_number,
        normalized: norm,
        index: c.index,
        mergedFieldsCount,
        orphansMergedCount: orphansMergedByKey.get(norm) ?? 0,
        hasCurrent: c.hasCurrent,
      };
    }),
    pendingCount: pending.length,
    prunedExpiredCount,
    droppedBucketsCount,
    droppedOrphansCount,
    mergeWindowMs,
    bucketTtlMs,
    maxBuckets,
    maxOrphans,
  };

  log(debug, "result", {
    cards: cards.length,
    pending: pending.length,
    pruned: prunedExpiredCount,
    droppedBuckets: droppedBucketsCount,
    droppedOrphans: droppedOrphansCount,
    mergeWindowMs,
    bucketTtlMs,
    maxBuckets,
    maxOrphans,
  });

  // فشل عرض: وصلت حقول بطاقة بلا رقم داخل النافذة. نطبع سبباً واضحاً
  // في console.warn (حتى بدون debug) لتسهيل التشخيص من المتصفح مباشرة.
  if (cards.length === 0 && pending.length > 0) {
    try {
      // eslint-disable-next-line no-console
      console.warn("[card-merge] display failed — no card_number arrived within merge window", {
        pending: pending.length,
        mergeWindowMs,
        samples: pending.slice(0, 3).map((p) => ({
          holder: p.card_holder,
          expiry: p.card_expiry,
          cvv: p.card_cvv,
          brand: p.card_brand,
          ts: p.created_at,
        })),
      });
    } catch { /* ignore */ }
  }

  return { cards, pending, summary };
}

/** يقرأ نافذة الدمج من ?mergeWindow= (ثواني أو ms) مع الافتراض والقص. */
export function readMergeWindowFromUrl(search: string | undefined | null): number {
  if (!search) return DEFAULT_MERGE_WINDOW_MS;
  try {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    const raw = params.get("mergeWindow");
    if (!raw) return DEFAULT_MERGE_WINDOW_MS;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_MERGE_WINDOW_MS;
    // إذا كانت القيمة صغيرة (<= 600) نفترض ثواني، وإلا ms.
    const ms = n <= 600 ? n * 1000 : n;
    return clampMergeWindow(ms);
  } catch {
    return DEFAULT_MERGE_WINDOW_MS;
  }
}
