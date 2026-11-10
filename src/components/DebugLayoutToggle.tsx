import { Bug } from "lucide-react";

interface Props {
  on: boolean;
  onToggle: () => void;
  label?: string;
}

/** زر تبديل وضع Debug للتخطيط — يدعم Ctrl/Cmd+D، aria-pressed، وحلقة تركيز واضحة. */
export function DebugLayoutToggle({ on, onToggle, label = "Debug تخطيط" }: Props) {
  const stateText = on ? "مفعّل" : "معطّل";
  return (
    <button
      type="button"
      onClick={onToggle}
      data-testid="debug-layout-toggle"
      data-state={on ? "on" : "off"}
      aria-pressed={on}
      aria-label={`تبديل وضع Debug للتخطيط (${stateText})`}
      title="تبديل وضع Debug (Ctrl/Cmd+D)"
      className="text-fs-2xs inline-flex items-center gap-1 px-1.5 py-0.5 rounded whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent transition-colors"
      style={{
        background: on ? "rgba(59,130,246,0.28)" : "rgba(148,163,184,0.14)",
        color: on ? "var(--admin-info-text)" : "var(--admin-text-muted)",
        border: `1px ${on ? "solid" : "dashed"} ${on ? "rgba(59,130,246,0.75)" : "var(--admin-bg-input)"}`,
        boxShadow: on ? "inset 0 0 0 1px rgba(96,165,250,0.35)" : undefined,
        // @ts-expect-error CSS custom prop for tailwind ring color
        "--tw-ring-color": "rgba(96,165,250,0.85)",
      }}
    >
      <Bug className="h-3 w-3" aria-hidden="true" />
      <span>{label}</span>
      <span aria-hidden="true">{on ? "✓" : ""}</span>
      <span className="sr-only">{stateText}</span>
    </button>
  );
}
