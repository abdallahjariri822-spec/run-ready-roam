import { CreditCard, Smartphone, KeyRound, Navigation, Activity } from "lucide-react";

const T = {
  cardBg: "var(--admin-bg-header)",
  cardBorder: "var(--admin-border)",
  panelBg: "var(--admin-bg-input)",
  textHeading: "var(--admin-text-heading)",
  textPrimary: "var(--admin-text-primary)",
  textSecondary: "var(--admin-text-secondary)",
  textMuted: "var(--admin-text-muted)",
};

function SkelBox({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div
      className={`skel ${className ?? ""}`}
      style={{ backgroundColor: "var(--admin-bg-input)", ...style }}
    />
  );
}

export function DashboardCardSkeleton() {
  return (
    <div
      className="rounded-xl overflow-hidden flex flex-col h-full skeleton-fade-in"
      style={{
        background: T.cardBg,
        border: `1px solid ${T.cardBorder}`,
        minHeight: "260px",
        boxShadow: "0 4px 14px -8px rgba(0,0,0,0.45), 0 1px 0 var(--admin-border) inset",
      }}
    >
      <div
        className="px-2 py-1.5 flex items-center justify-between gap-1.5"
        style={{ background: "var(--admin-bg-input)", borderBottom: `1px solid ${T.cardBorder}` }}
      >
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5" style={{ color: T.textMuted }} />
          <SkelBox className="h-3 w-28" />
        </div>
        <SkelBox className="h-3 w-20" />
      </div>

      <div className="p-2 flex flex-col gap-1.5 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <SkelBox className="h-4 w-36" />
            <SkelBox className="h-3 w-24" />
          </div>
          <div className="shrink-0 flex flex-col items-end gap-1">
            <SkelBox className="h-5 w-20 rounded-full" />
            <SkelBox className="h-3 w-14" />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {[CreditCard, KeyRound, Smartphone].map((Icon, index) => (
            <div
              key={index}
              className="rounded-md p-1.5 space-y-1"
              style={{ background: "var(--admin-bg-input)", border: `1px solid ${T.cardBorder}` }}
            >
              <Icon className="h-3 w-3" style={{ color: T.textMuted }} />
              <SkelBox className="h-3 w-full" />
              <SkelBox className="h-3 w-2/3" />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {Array.from({ length: 3 }).map((_, index) => (
            <div
              key={index}
              className="rounded-md p-1.5 flex items-center justify-between"
              style={{ background: "var(--admin-bg-input)", border: `1px solid ${T.cardBorder}` }}
            >
              <SkelBox className="h-3 w-14" />
              <SkelBox className="h-4 w-10" />
            </div>
          ))}
        </div>

        <div
          className="rounded-md p-1.5 flex items-center justify-between gap-2"
          style={{ background: "var(--admin-bg-input)", border: `1px solid ${T.cardBorder}` }}
        >
          <div className="flex items-center gap-2">
            <Navigation className="h-3.5 w-3.5" style={{ color: T.textMuted }} />
            <SkelBox className="h-3 w-20" />
          </div>
          <div className="flex items-center gap-1">
            <SkelBox className="h-6 w-14 rounded-md" />
            <SkelBox className="h-6 w-14 rounded-md" />
          </div>
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5">
            <SkelBox className="h-3 w-16" />
            <span style={{ color: T.textMuted }}>•</span>
            <SkelBox className="h-3 w-14" />
          </div>
          <SkelBox className="h-6 w-14 rounded-md" />
        </div>
      </div>
    </div>
  );
}

export function DashboardSkeletonGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-1.5 md:gap-2 items-stretch">
      {Array.from({ length: count }).map((_, i) => (
        <DashboardCardSkeleton key={i} />
      ))}
    </div>
  );
}
