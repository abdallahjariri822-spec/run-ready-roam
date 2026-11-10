import { Loader2 } from "lucide-react";
import { memo } from "react";

export type QuickActionSize = "sm" | "md" | "lg";

export interface QuickActionButtonProps {
  label: string;
  icon?: React.ReactNode;
  color?: string;
  active?: boolean;
  loading?: boolean;
  disabled?: boolean;
  size?: QuickActionSize;
  wrap?: boolean;
  onClick?: () => void;
  title?: string;
  className?: string;
  type?: "button" | "submit" | "reset";
}

/**
 * زر إجراء سريع موحّد للداشبورد.
 * يثبّت الارتفاع والخط والحشوة والحواف ليكون متناسقاً في كل الأقسام.
 * يدعم حالات hover / active / disabled / focus-visible مع تباين مناسب.
 * يدعم wrap لعرض النص على سطرين في الأزرار المضغوطة.
 */
export const QuickActionButton = memo(function QuickActionButton({
  label,
  icon,
  color,
  active = false,
  loading = false,
  disabled = false,
  size = "md",
  wrap = false,
  onClick,
  title,
  className = "",
  type = "button",
}: QuickActionButtonProps) {
  const isActive = active || loading;
  const baseColor = color || "var(--admin-accent)";

  const sizeClasses = {
    sm: "h-8 px-2 text-fs-sm gap-1.5 rounded-md",
    md: "h-9 px-2.5 text-fs-md gap-2 rounded-lg",
    lg: "h-10 px-3 text-fs-lg gap-2 rounded-lg",
  };

  const wrapClasses = {
    sm: "h-8 px-1 py-0 text-fs-2xs gap-1 rounded-md",
    md: "h-9 px-1.5 py-0 text-fs-xs gap-1 rounded-lg",
    lg: "h-10 px-2 py-0 text-fs-sm gap-1.5 rounded-lg",
  };

  const iconSize = {
    sm: "h-4 w-4",
    md: "h-4 w-4",
    lg: "h-5 w-5",
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      data-loading={loading}
      onClick={onClick}
      title={title}
      className={[
        "inline-flex items-center justify-center min-w-0",
        "font-bold text-center align-middle",
        "transition-all duration-150",
        "border",
        "hover:bg-[var(--qa-bg-hover)] hover:border-[var(--qa-border-hover)] hover:translate-y-[-1px]",
        "active:scale-[0.96] active:brightness-95",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1",
        "disabled:opacity-50 disabled:cursor-not-allowed disabled:saturate-50",
        wrap ? wrapClasses[size] : sizeClasses[size],
        className,
      ].join(" ")}
      style={{
        ["--qa-color" as string]: baseColor,
        ["--qa-bg" as string]: isActive
          ? "color-mix(in oklab, var(--qa-color) 35%, #0b1220)"
          : "color-mix(in oklab, var(--qa-color) 28%, #0b1220)",
        ["--qa-bg-hover" as string]: isActive
          ? "color-mix(in oklab, var(--qa-color) 50%, #0b1220)"
          : "color-mix(in oklab, var(--qa-color) 40%, #0b1220)",
        ["--qa-border" as string]: isActive
          ? "color-mix(in oklab, var(--qa-color) 80%, transparent)"
          : "color-mix(in oklab, var(--qa-color) 65%, transparent)",
        ["--qa-border-hover" as string]: isActive
          ? "color-mix(in oklab, var(--qa-color) 95%, transparent)"
          : "color-mix(in oklab, var(--qa-color) 80%, transparent)",
        background: "var(--qa-bg)",
        color: isActive ? "#ffffff" : "var(--admin-text-primary)",
        borderColor: "var(--qa-border)",
        boxShadow: isActive
          ? `0 0 0 1px var(--qa-border), 0 0 16px -2px color-mix(in oklab, var(--qa-color) 70%, transparent), 0 4px 18px -3px color-mix(in oklab, var(--qa-color) 60%, transparent)${loading ? ", inset 0 0 12px color-mix(in oklab, var(--qa-color) 30%, transparent)" : ""}`
          : "0 2px 6px -1px color-mix(in oklab, var(--qa-color) 25%, transparent)",
        textShadow: "0 1px 0 rgba(0,0,0,0.25)",
        ["--tw-ring-color" as string]: "color-mix(in oklab, var(--qa-color) 90%, transparent)",
        ["--tw-ring-offset-color" as string]: "var(--admin-bg-page)",
        lineHeight: wrap ? "1.2" : "1.25",
        ...(loading
          ? {
              animation: "pulse-loading 1.2s ease-in-out infinite",
            }
          : {}),
      }}
    >
      {loading ? (
        <Loader2 className={`${iconSize[size]} animate-spin shrink-0`} />
      ) : (
        <>{icon && <span className={`${iconSize[size]} shrink-0`}>{icon}</span>}</>
      )}
      <span className={wrap ? "min-w-0 w-full line-clamp-2 leading-tight" : "min-w-0 truncate leading-none"}>
        {label}
      </span>
    </button>
  );
});


interface QuickActionGridProps {
  children: React.ReactNode;
  columns?: 2 | 3 | 4 | 5 | 6;
  className?: string;
  gap?: "xs" | "sm" | "md";
}

const gridCols: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-2 sm:grid-cols-3",
  4: "grid-cols-2 sm:grid-cols-3 md:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-3 md:grid-cols-5",
  6: "grid-cols-2 sm:grid-cols-4 md:grid-cols-6",
};

/**
 * شبكة أزرار إجراء سريع موحّدة.
 * تثبّت الفجوات والأعمدة لكل أحجام الشاشات.
 */
export function QuickActionGrid({
  children,
  columns = 4,
  className = "",
  gap = "sm",
}: QuickActionGridProps) {
  const gapClasses = {
    xs: "gap-1",
    sm: "gap-1.5",
    md: "gap-2",
  };

  return (
    <div
      className={[
        "grid auto-rows-fr",
        gridCols[columns],
        gapClasses[gap],
        className,
      ].join(" ")}
    >
      {children}
    </div>
  );
}
