import { useState } from "react";
import { AlertTriangle, RefreshCw, ChevronDown, ChevronUp, Copy, Check, Trash2 } from "lucide-react";


export function formatErrorDetails(e: unknown): string {
  try {
    if (e instanceof Error) {
      const parts: string[] = [];
      parts.push(`${e.name}: ${e.message}`);
      const anyE = e as unknown as Record<string, unknown>;
      const status = anyE.status ?? anyE.code;
      if (status !== undefined) parts.push(`status: ${String(status)}`);
      if (typeof e.stack === "string") parts.push(e.stack);
      const cause = (e as { cause?: unknown }).cause;
      if (cause) parts.push(`cause: ${typeof cause === "string" ? cause : JSON.stringify(cause)}`);
      return parts.join("\n");
    }
    if (typeof e === "string") return e;
    return JSON.stringify(e, null, 2);
  } catch {
    return String(e);
  }
}


type Props = {
  message?: string;
  details?: string;
  onRetry: () => void;
  onClearAndRetry?: () => void;
  retrying?: boolean;
};


export function HistoryErrorBanner({ message, details, onRetry, onClearAndRetry, retrying }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const shortMsg = message || "تعذّر تحميل السجل. البيانات الظاهرة قد تكون قديمة.";
  const fullText = details ? `${shortMsg}\n\n${details}` : shortMsg;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullText);
      } else {
        const ta = document.createElement("textarea");
        ta.value = fullText;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* noop */
    }
  };

  return (
    <div
      role="alert"
      className="text-fs-xs rounded-md px-2 py-1.5 space-y-1.5"
      style={{
        background: "rgba(220,80,80,0.10)",
        border: "1px solid rgba(220,80,80,0.30)",
        color: "var(--admin-text-primary)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 min-w-0 text-right"
          aria-expanded={open}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: "#e57373" }} />
          <span className="truncate">{shortMsg}</span>
          {open ? (
            <ChevronUp className="h-3 w-3 shrink-0 opacity-70" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
          )}
        </button>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            title="نسخ رسالة الخطأ"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold transition active:scale-[0.98]"
            style={{
              background: "var(--admin-bg-input)",
              color: "var(--admin-text-secondary)",
              border: "1px solid var(--admin-bg-input)",
            }}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "تم النسخ" : "نسخ"}
          </button>
          {onClearAndRetry && (
            <button
              type="button"
              onClick={onClearAndRetry}
              disabled={retrying}
              title="مسح الكاش وإعادة الجلب"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
              style={{
                background: "var(--admin-bg-input)",
                color: "var(--admin-text-secondary)",
                border: "1px solid var(--admin-bg-input)",
              }}
            >
              <Trash2 className="h-3 w-3" />
              مسح الكاش
            </button>
          )}
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              background: "var(--admin-bg-input)",
              color: "var(--admin-text-secondary)",
              border: "1px solid var(--admin-bg-input)",
            }}
          >
            <RefreshCw className={`h-3 w-3 ${retrying ? "animate-spin" : ""}`} />
            إعادة المحاولة
          </button>

        </div>
      </div>
      {open && (
        <pre
          className="text-fs-2xs leading-relaxed whitespace-pre-wrap break-words rounded p-1.5 max-h-40 overflow-auto"
          style={{
            background: "rgba(0,0,0,0.25)",
            color: "var(--admin-text-secondary)",
            direction: "ltr",
            textAlign: "left",
          }}
        >
          {details || shortMsg}
        </pre>
      )}
    </div>
  );
}
