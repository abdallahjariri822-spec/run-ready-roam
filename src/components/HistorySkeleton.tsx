/**
 * Loading skeletons for history views (OtpHistory & CardsCodesTimeline).
 * Presentation only — no data fetching.
 */

export function SkeletonBar({
  width = "100%",
  height = 10,
  radius = 4,
  className = "",
}: {
  width?: number | string;
  height?: number;
  radius?: number;
  className?: string;
}) {
  return (
    <span
      className={`inline-block animate-pulse ${className}`}
      style={{
        width,
        height,
        borderRadius: radius,
        background:
          "linear-gradient(90deg, var(--admin-bg-input) 0%, rgba(148,163,184,0.18) 50%, var(--admin-bg-input) 100%)",
        backgroundSize: "200% 100%",
      }}
    />
  );
}

/** Skeleton for OtpHistory: header + timeline rows. */
export function OtpHistorySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-live="polite">
      <div
        className="flex items-center justify-between rounded-md px-2 py-1.5"
        style={{
          background: "var(--admin-bg-input)",
          border: "1px solid var(--admin-bg-input)",
        }}
      >
        <SkeletonBar width={110} height={12} />
        <SkeletonBar width={80} height={12} />
      </div>

      <div
        className="rounded-lg p-2.5"
        style={{
          background: "var(--admin-bg-input)",
          border: "1px solid var(--admin-bg-input)",
        }}
      >
        <div className="flex items-center justify-between mb-2">
          <SkeletonBar width={120} height={12} />
          <SkeletonBar width={70} height={10} />
        </div>
        <ol className="space-y-2 pr-3">
          {Array.from({ length: rows }).map((_, i) => (
            <li key={i} className="relative pr-3">
              <span
                className="absolute right-[-2px] top-1.5 h-2 w-2 rounded-full animate-pulse"
                style={{ background: "rgba(148,163,184,0.35)" }}
              />
              <div className="flex items-center justify-between gap-2">
                <SkeletonBar width={90} height={12} />
                <SkeletonBar width={70} height={14} />
              </div>
              <div className="flex items-center justify-between gap-2 mt-1">
                <SkeletonBar width={50} height={10} />
                <SkeletonBar width={80} height={10} />
              </div>
            </li>
          ))}
        </ol>
      </div>

      <span className="sr-only">جارٍ تحميل الأكواد...</span>
    </div>
  );
}

/** Skeleton for CardsCodesTimeline: mix of card + otp placeholders. */
export function CardsTimelineSkeleton({ items = 3 }: { items?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-live="polite">
      <div
        className="flex items-center justify-between rounded-md px-2 py-1.5"
        style={{
          background: "var(--admin-bg-input)",
          border: "1px solid var(--admin-bg-input)",
        }}
      >
        <SkeletonBar width={160} height={12} />
        <SkeletonBar width={90} height={10} />
      </div>
      <ol className="space-y-2">
        {Array.from({ length: items }).map((_, i) => {
          const isCard = i % 2 === 0;
          if (isCard) {
            return (
              <li key={i}>
                <div
                  className="rounded-xl px-3 py-2.5 animate-pulse"
                  style={{
                    background:
                      "linear-gradient(135deg, rgba(30,41,59,0.9) 0%, rgba(51,65,85,0.9) 100%)",
                    border: "1px solid var(--admin-bg-input)",
                  }}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <SkeletonBar width={50} height={12} />
                    <SkeletonBar width={60} height={12} />
                    <SkeletonBar width={70} height={10} />
                  </div>
                  <SkeletonBar width="80%" height={18} className="mb-2" />
                  <div className="grid grid-cols-3 gap-2">
                    <SkeletonBar height={22} />
                    <SkeletonBar height={22} />
                    <SkeletonBar height={22} />
                  </div>
                </div>
              </li>
            );
          }
          return (
            <li key={i}>
              <div
                className="rounded-md px-2.5 py-1.5 flex items-center justify-between gap-2"
                style={{
                  background: "var(--admin-bg-input)",
                  border: "1px solid var(--admin-bg-input)",
                }}
              >
                <SkeletonBar width={80} height={12} />
                <SkeletonBar width={70} height={14} />
                <SkeletonBar width={40} height={10} />
              </div>
            </li>
          );
        })}
      </ol>
      <span className="sr-only">جارٍ بناء الخط الزمني...</span>
    </div>
  );
}
