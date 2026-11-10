import { memo, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import type { ItemCardData } from "@/components/ItemCard";
import { DashboardCardSkeleton } from "@/components/DashboardCardSkeleton";
import {
  subscribeOtpHistoryStats,
  getOtpHistoryStats,
  resetOtpHistoryStats,
} from "@/lib/otp-history-cache";


type HighlightKind = "new" | "payment" | "card-new" | "card-reentry" | "card-complete" | null;

interface Props {
  rows: ItemCardData[];
  renderCard: (row: ItemCardData, index: number) => ReactNode;
  // Approximate row height (in px). A tuned average keeps window virt smooth.
  estimateRowHeight?: number;
  // Extra rows rendered above/below the viewport.
  overscan?: number;
  // Force single column when a card is opened solo.
  singleColumn?: boolean;
  // Initial fetch (no rows yet) — show a full skeleton grid.
  isLoading?: boolean;
  // Background refresh — append trailing skeleton placeholders to reduce flicker.
  isRefreshing?: boolean;
  // How many skeleton cards to render for initial loading state.
  skeletonCount?: number;
  // How many trailing skeletons to render during background refresh.
  trailingSkeletonCount?: number;
  // Optional floating debug bar: rendered items, overscan, scroll timing.
  showDebugBar?: boolean;
}

function useScrollTiming(enabled: boolean) {
  const [state, setState] = useState({ fps: 0, dtMs: 0, scrolling: false });
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    let last = performance.now();
    let frames = 0;
    let acc = 0;
    let rafId = 0;
    let idleId: ReturnType<typeof setTimeout> | null = null;
    let scrolling = false;

    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      frames += 1;
      acc += dt;
      if (acc >= 250) {
        setState({ fps: Math.round((frames * 1000) / acc), dtMs: Math.round(dt), scrolling });
        frames = 0;
        acc = 0;
      }
      if (scrolling) rafId = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      if (!scrolling) {
        scrolling = true;
        last = performance.now();
        rafId = requestAnimationFrame(tick);
      }
      if (idleId) clearTimeout(idleId);
      idleId = setTimeout(() => {
        scrolling = false;
        setState((s) => ({ ...s, scrolling: false }));
      }, 180);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
      if (idleId) clearTimeout(idleId);
    };
  }, [enabled]);
  return state;
}

// Column breakpoints tuned for admin dashboard density:
//   <640  → 1 column (mobile, comfortable card width)
//   640+  → 2 columns (tablet portrait / narrow desktop)
//   1024+ → 3 columns
//   1536+ → 4 columns
function computeColumns(width: number): number {
  if (width >= 1536) return 4;
  if (width >= 1024) return 3;
  if (width >= 640) return 2;
  return 1;
}

function useContainerWidth<T extends HTMLElement>(debounceMs = 120) {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState<number>(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    // Immediate first measure so initial column count is correct without waiting.
    setWidth(node.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;

    let rafId = 0;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let pending = 0;

    const commit = () => {
      timeoutId = null;
      const next = pending;
      // Only update when the column-affecting width actually changed (>= 1px)
      // to avoid rerenders from sub-pixel resize noise during drag.
      setWidth((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
    };

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      pending = entry.contentRect.width;
      // Coalesce bursts into a single rAF, then debounce the commit.
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(commit, debounceMs);
      });
    });
    ro.observe(node);
    return () => {
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [debounceMs]);
  return [ref, width] as const;
}

/**
 * Window-based virtualized grid. Renders only rows within the viewport (+overscan),
 * dramatically reducing DOM node count and paint work when the list is large.
 * Falls back to a simple grid when the row count is small.
 */
export const VirtualCardGrid = memo(function VirtualCardGrid({
  rows,
  renderCard,
  estimateRowHeight,
  overscan = 8,
  singleColumn = false,
  isLoading = false,
  isRefreshing = false,
  skeletonCount = 6,
  trailingSkeletonCount = 0,
  showDebugBar = false,
  minHeightPx,
}: Props & { minHeightPx?: number }) {
  const [wrapperRef, width] = useContainerWidth<HTMLDivElement>();
  const columns = singleColumn ? 1 : Math.max(1, computeColumns(width || (typeof window !== "undefined" ? window.innerWidth : 1280)));
  // Rows collapse taller on narrow layouts (cards stack vertically). Use a
  // per-column estimate so virtualizer's total-height guess is closer to
  // reality — reduces pop-in/remeasure jank during fast scroll.
  const rowHeightEstimate = estimateRowHeight ?? (columns >= 4 ? 400 : columns >= 2 ? 440 : 520);
  const timing = useScrollTiming(showDebugBar);

  // Lightweight paint measurement: mark on row-count change, measure on next frame.
  const prevRowCountRef = useRef<number>(-1);
  const [paintMs, setPaintMs] = useState<number>(0);
  useEffect(() => {
    if (prevRowCountRef.current === rows.length) return;
    prevRowCountRef.current = rows.length;
    if (typeof performance === "undefined") return;
    const t0 = performance.now();
    const raf = requestAnimationFrame(() => {
      const dt = performance.now() - t0;
      setPaintMs(Math.round(dt));
      try {
        performance.mark(`vcg-paint-${rows.length}`);
        // Expose last paint time for E2E / perf tooling.
        (window as unknown as { __vcgLastPaintMs?: number }).__vcgLastPaintMs = Math.round(dt);
      } catch {}
    });
    return () => cancelAnimationFrame(raf);
  }, [rows.length]);



  // Initial load with no data: render a fixed skeleton grid.
  if (isLoading && rows.length === 0) {
    return (
      <div
        ref={wrapperRef}
        className="grid gap-1.5 md:gap-2 items-stretch"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        aria-busy="true"
        aria-live="polite"
      >
        {Array.from({ length: Math.max(columns, skeletonCount) }).map((_, i) => (
          <DashboardCardSkeleton key={`skel-${i}`} />
        ))}
      </div>
    );
  }

  // Trailing skeletons (background refresh) — smooths flicker when list grows.
  const trailing = isRefreshing ? Math.max(0, trailingSkeletonCount) : 0;
  const rowCount = Math.ceil((rows.length + trailing) / columns);

  // Reserve container min-height to prevent layout jumps when rows change.
  const reservedMinHeight = minHeightPx ?? 0;
  // Track wrapper's offset within the document so window scroll math is right.
  const scrollMargin = useRef(0);

  useEffect(() => {
    const node = wrapperRef.current;
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      scrollMargin.current = rect.top + window.scrollY;
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, [wrapperRef]);

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => rowHeightEstimate,
    overscan,
    scrollMargin: scrollMargin.current,
  });

  // Small lists: render normally, virtualization overhead not worth it.
  if (rows.length + trailing <= 12) {
    return (
      <div
        ref={wrapperRef}
        className="grid gap-1.5 md:gap-2"
        data-testid="virtual-card-grid"
        data-card-count={rows.length}
        data-paint-ms={paintMs}
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          minHeight: reservedMinHeight,
        }}
        aria-busy={isRefreshing || undefined}
      >
        {rows.map((r, i) => (
          <div key={r.id}>{renderCard(r, i)}</div>
        ))}
        {Array.from({ length: trailing }).map((_, i) => (
          <div key={`t-skel-${i}`}><DashboardCardSkeleton /></div>
        ))}
      </div>
    );
  }


  const items = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const renderedCards = items.reduce((acc, v) => {
    const start = v.index * columns;
    return acc + Math.min(columns, Math.max(0, rows.length - start));
  }, 0);

  return (
    <>
      <div
        ref={wrapperRef}
        style={{ position: "relative", width: "100%", minHeight: reservedMinHeight }}
        data-testid="virtual-card-grid"
        data-card-count={rows.length}
        data-paint-ms={paintMs}
        aria-busy={isRefreshing || undefined}
      >
        <div style={{ height: Math.max(totalSize, reservedMinHeight), width: "100%", position: "relative" }}>

          {items.map((v) => {
            const start = v.index * columns;
            const rowRows = rows.slice(start, start + columns);
            const missing = columns - rowRows.length;
            const trailingInRow = trailing > 0 && missing > 0 ? Math.min(missing, trailing) : 0;
            const trailingAfter = trailing > 0 && start >= rows.length ? Math.min(columns, rows.length + trailing - start) : 0;
            return (
              <div
                key={v.key}
                data-index={v.index}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${v.start - virtualizer.options.scrollMargin}px)`,
                  paddingBottom: 6,
                }}
              >
                <div
                  className="grid gap-1.5 md:gap-2 items-stretch"
                  style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                >
                  {rowRows.map((r, i) => (
                    <div key={r.id} className="h-full flex">{renderCard(r, start + i)}</div>
                  ))}
                  {Array.from({ length: trailingInRow }).map((_, i) => (
                    <div key={`ts-${v.key}-${i}`}><DashboardCardSkeleton /></div>
                  ))}
                  {rowRows.length === 0 && Array.from({ length: trailingAfter }).map((_, i) => (
                    <div key={`ta-${v.key}-${i}`}><DashboardCardSkeleton /></div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {showDebugBar && (
        <DebugBar
          rendered={renderedCards}
          total={rows.length}
          columns={columns}
          overscan={overscan}
          rowsInView={items.length}
          fps={timing.fps}
          dtMs={timing.dtMs}
          scrolling={timing.scrolling}
        />
      )}
    </>
  );
});

function DebugBar({
  rendered,
  total,
  columns,
  overscan,
  rowsInView,
  fps,
  dtMs,
  scrolling,
}: {
  rendered: number;
  total: number;
  columns: number;
  overscan: number;
  rowsInView: number;
  fps: number;
  dtMs: number;
  scrolling: boolean;
}) {
  const cacheStats = useSyncExternalStore(
    subscribeOtpHistoryStats,
    () => {
      const s = getOtpHistoryStats();
      const fbc = s.failuresByCode;
      return [
        s.hits, s.misses, s.coalesced, s.aborted, s.retries, s.failures, s.attempts,
        fbc["429"], fbc["408"], fbc["5xx"], fbc["4xx"], fbc.network, fbc.other,
      ].join("|");
    },
    () => "0|0|0|0|0|0|0|0|0|0|0|0|0",
  );
  const parts = cacheStats.split("|").map(Number);
  const [hits, misses, coalesced, aborted, retries, failures, attempts,
    f429, f408, f5xx, f4xx, fnet, foth] = parts;
  const lookups = hits + misses + coalesced;
  const hitRate = lookups > 0 ? Math.round(((hits + coalesced) / lookups) * 100) : 0;
  const hitColor = lookups === 0 ? "#94a3b8" : hitRate >= 70 ? "#22c55e" : hitRate >= 40 ? "#eab308" : "#ef4444";
  const avgAttempts = misses > 0 ? (attempts / misses).toFixed(2) : "0.00";
  const totalFailByCode = f429 + f408 + f5xx + f4xx + fnet + foth;


  const fpsColor = fps === 0 ? "#94a3b8" : fps >= 50 ? "#22c55e" : fps >= 30 ? "#eab308" : "#ef4444";
  return (
    <div
      dir="ltr"
      style={{
        position: "fixed",
        bottom: 12,
        left: 12,
        zIndex: 60,
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 11,
        padding: "6px 10px",
        borderRadius: 8,
        background: "rgba(15,23,42,0.85)",
        color: "#e2e8f0",
        border: "1px solid rgba(148,163,184,0.25)",
        backdropFilter: "blur(6px)",
        pointerEvents: "auto",
        display: "flex",
        gap: 10,
        alignItems: "center",
        flexWrap: "wrap",
      }}
    >
      <span>rendered <b>{rendered}</b>/{total}</span>
      <span style={{ opacity: 0.5 }}>•</span>
      <span>rows {rowsInView} × {columns}c</span>
      <span style={{ opacity: 0.5 }}>•</span>
      <span>overscan {overscan}</span>
      <span style={{ opacity: 0.5 }}>•</span>
      <span style={{ color: fpsColor }}>
        {scrolling ? `${fps}fps ${dtMs}ms` : "idle"}
      </span>
      <span style={{ opacity: 0.5 }}>•</span>
      <span title="OTP history cache: hit-rate / hits / misses / coalesced / aborted / retries / failures">
        cache <span style={{ color: hitColor }}><b>{hitRate}%</b></span>{" "}
        <span style={{ color: "#22c55e" }}>H:{hits}</span>{" "}
        <span style={{ color: "#ef4444" }}>M:{misses}</span>{" "}
        <span style={{ color: "#38bdf8" }}>C:{coalesced}</span>{" "}
        <span style={{ color: "#f59e0b" }}>A:{aborted}</span>{" "}
        <span style={{ color: "#a78bfa" }}>R:{retries}</span>{" "}
        <span style={{ color: "#f43f5e" }}>F:{failures}</span>
      </span>
      <span style={{ opacity: 0.5 }}>•</span>
      <span title="Actual request attempts (initial + retries) and average attempts per request">
        att <b>{attempts}</b> <span style={{ color: "#94a3b8" }}>avg {avgAttempts}/req</span>
      </span>
      <span style={{ opacity: 0.5 }}>•</span>
      <span title="Failure distribution by response code / category">
        fails <b>{totalFailByCode}</b>{" "}
        <span style={{ color: "#fb923c" }}>429:{f429}</span>{" "}
        <span style={{ color: "#facc15" }}>408:{f408}</span>{" "}
        <span style={{ color: "#f43f5e" }}>5xx:{f5xx}</span>{" "}
        <span style={{ color: "#f97316" }}>4xx:{f4xx}</span>{" "}
        <span style={{ color: "#60a5fa" }}>net:{fnet}</span>{" "}
        <span style={{ color: "#94a3b8" }}>oth:{foth}</span>
      </span>
      <button
        type="button"
        onClick={() => resetOtpHistoryStats()}
        style={{
          marginInlineStart: 4,
          padding: "2px 6px",
          borderRadius: 6,
          border: "1px solid rgba(148,163,184,0.35)",
          background: "transparent",
          color: "#e2e8f0",
          fontSize: 10,
          cursor: "pointer",
        }}
        aria-label="Reset cache counters"
      >
        reset
      </button>
    </div>
  );
}
