import { useState } from "react";

/**
 * VersionBadge — يعرض معرّف النشر ووقت آخر بناء داخل /mafia911
 * حتى يتأكد المسؤول أنه يشاهد النسخة الصحيحة بعد كل نشر.
 * البيانات مصدرها import.meta.env المحقونة وقت البناء (vite.config.ts).
 */
export function VersionBadge() {
  const rawId = (import.meta.env.VITE_BUILD_ID as string | undefined) ?? "development";
  const rawTime = (import.meta.env.VITE_BUILD_TIME as string | undefined) ?? "";
  const shortId = rawId.length > 7 ? rawId.slice(0, 7) : rawId;
  const [copied, setCopied] = useState(false);

  const timeLabel = (() => {
    if (!rawTime) return "—";
    try {
      const d = new Date(rawTime);
      return d.toLocaleString("ar-SA", {
        timeZone: "Asia/Riyadh",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit",
      });
    } catch { return rawTime; }
  })();

  const full = `build ${rawId}\n${rawTime}`;

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(full);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore */ }
  };

  return (
    <button
      type="button"
      onClick={onCopy}
      title={full}
      aria-label={`إصدار الداشبورد ${shortId} — ${timeLabel}`}
      data-testid="version-badge"
      data-build-id={rawId}
      data-build-time={rawTime}
      className="hidden md:inline-flex items-center gap-1.5 h-7 px-2 rounded-md font-mono text-fs-2xs leading-none transition hover:bg-black/5 dark:hover:bg-white/5"
      style={{
        border: "1px solid rgba(148,163,184,.35)",
        color: "rgba(148,163,184,.9)",
        background: "transparent",
      }}
    >
      <span aria-hidden>⛭</span>
      <span>v:{shortId}</span>
      <span aria-hidden style={{ opacity: 0.5 }}>·</span>
      <span>{timeLabel}</span>
      {copied && <span style={{ color: "#22c55e" }}>✓</span>}
    </button>
  );
}
