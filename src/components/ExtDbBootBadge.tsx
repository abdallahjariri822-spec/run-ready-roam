import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, XCircle, Loader2, ShieldCheck, ShieldAlert, RefreshCw } from "lucide-react";
import { checkExtDbBootFn } from "@/lib/ext-db-boot-check.functions";

type Result = Awaited<ReturnType<typeof checkExtDbBootFn>>;

interface Props {
  collapsed?: boolean;
}

const REFRESH_MS = 60_000;

export function ExtDbBootBadge({ collapsed }: Props) {
  const check = useServerFn(checkExtDbBootFn);
  const [state, setState] = useState<
    { status: "loading" } | { status: "done"; data: Result } | { status: "error"; message: string }
  >({ status: "loading" });
  const [busy, setBusy] = useState(false);

  const runCheck = () => {
    setBusy(true);
    return check()
      .then((data) => setState({ status: "done", data }))
      .catch((e) =>
        setState({ status: "error", message: e instanceof Error ? e.message : String(e) }),
      )
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    let alive = true;
    const tick = () => {
      if (!alive) return;
      check()
        .then((data) => alive && setState({ status: "done", data }))
        .catch(
          (e) =>
            alive &&
            setState({ status: "error", message: e instanceof Error ? e.message : String(e) }),
        );
    };
    tick();
    const id = setInterval(tick, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [check]);

  if (state.status === "loading") {
    return (
      <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-fs-xs">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
        {!collapsed && <span className="truncate text-muted-foreground">فحص الاتصال…</span>}
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div
        className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-fs-xs bg-red-500/10"
        title={`تعذر الفحص: ${state.message}`}
      >
        <XCircle className="h-4 w-4 shrink-0 text-red-500" />
        {!collapsed && <span className="truncate text-red-600 dark:text-red-400">تعذر الفحص</span>}
      </div>
    );
  }

  const { reachable, host, hasUrl, hasPublishable, latencyMs, error, status, rlsProtected, rlsStatus, rlsNote } = state.data;
  const connOk = reachable && hasUrl && hasPublishable;
  const secOk = rlsProtected;

  const connLabel = connOk ? `متصل • ${host}` : error || "غير متصل";
  const secLabel = secOk
    ? `أمان RLS • ${rlsStatus || "OK"}`
    : `تحذير RLS • ${rlsStatus || "?"}`;

  const tooltip = [
    `EXT DB`,
    `URL: ${hasUrl ? "✓" : "✗"}`,
    `Publishable: ${hasPublishable ? "✓" : "✗"}`,
    `Host: ${host || "-"}`,
    `HTTP: ${status}`,
    `Latency: ${latencyMs}ms`,
    error ? `Error: ${error}` : "",
    ``,
    `— فحص أمان —`,
    `client_registrations anon: HTTP ${rlsStatus}`,
    rlsNote,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div className="flex flex-col gap-1" title={tooltip}>
      <div
        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-fs-xs ${connOk ? "bg-emerald-500/10" : "bg-red-500/10"}`}
      >
        {connOk ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
        ) : (
          <XCircle className="h-4 w-4 shrink-0 text-red-500" />
        )}
        {!collapsed && (
          <span
            className={`truncate ${connOk ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}
          >
            {connLabel}
            {connOk && ` (${latencyMs}ms)`}
          </span>
        )}
        {!collapsed && (
          <button
            type="button"
            onClick={runCheck}
            disabled={busy}
            className="ml-auto inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-50"
            title="إعادة الفحص الآن"
            aria-label="إعادة الفحص"
          >
            <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
          </button>
        )}
      </div>
      <div
        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-fs-xs ${secOk ? "bg-emerald-500/10" : "bg-amber-500/10"}`}
      >
        {secOk ? (
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
        ) : (
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-500" />
        )}
        {!collapsed && (
          <span
            className={`truncate ${secOk ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}
          >
            {secLabel}
          </span>
        )}
      </div>
    </div>
  );
}
