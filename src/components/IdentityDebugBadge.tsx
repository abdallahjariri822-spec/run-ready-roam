import { useMemo, useState } from "react";
import { customerIdentityKeys, type CustomerIdentityRow } from "@/lib/dashboard-merge";

const KIND_LABEL: Record<string, string> = {
  prog: "progress_token",
  sess: "session_id",
  nid: "national_id",
  phone: "phone",
  email: "email",
};

/**
 * Debug badge on every card. Shows the identity keys derived from this row
 * (progress_token / session_id / national_id / phone / email) so admins can
 * see WHY a record could potentially be linked to another card.
 *
 * Cards are isolated per `id`, so the "link key" for the card itself is
 * always `id:<uuid>`. This badge surfaces the additional identity signals.
 */
export function IdentityDebugBadge({
  row,
  collidesWith,
}: {
  row: CustomerIdentityRow;
  collidesWith?: string[]; // keys shared with other rows (from detectMergeCollisions)
}) {
  const [open, setOpen] = useState(false);
  const keys = useMemo(() => customerIdentityKeys(row), [row]);
  const collideSet = useMemo(() => new Set(collidesWith ?? []), [collidesWith]);

  if (keys.length === 0 && !row.id) return null;

  const hasCollision = keys.some((k) => collideSet.has(k));

  return (
    <span className="shrink-0 inline-flex items-center gap-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="مفاتيح الربط (debug)"
        className="px-1.5 py-0.5 rounded text-fs-xs font-mono"
        style={{
          background: hasCollision ? "#f59e0b22" : "var(--admin-bg-input)",
          color: hasCollision ? "#b45309" : "var(--admin-text-muted)",
          border: hasCollision ? "1px solid #f59e0b" : "1px solid transparent",
        }}
      >
        🔗 {keys.length}
      </button>
      {open && (
        <span
          className="rounded px-2 py-1 text-fs-xs font-mono"
          style={{
            background: "var(--admin-bg-input)",
            color: "var(--admin-text-heading)",
            maxWidth: 380,
            whiteSpace: "normal",
            lineHeight: 1.5,
          }}
        >
          <span style={{ color: "var(--admin-text-muted)" }}>
            مفتاح البطاقة:
          </span>{" "}
          <code>id:{String(row.id ?? "").slice(0, 8)}</code>
          {keys.length > 0 && (
            <>
              <br />
              <span style={{ color: "var(--admin-text-muted)" }}>
                مفاتيح الهوية:
              </span>
              <br />
              {keys.map((k) => {
                const [kind, ...rest] = k.split(":");
                const value = rest.join(":");
                const clash = collideSet.has(k);
                return (
                  <span key={k} className="inline-block me-1 mb-1">
                    <code
                      className="rounded px-1 py-0.5"
                      style={{
                        background: clash ? "#f59e0b33" : "#00000018",
                        color: clash ? "#b45309" : "var(--admin-text-heading)",
                        border: clash ? "1px solid #f59e0b" : "none",
                      }}
                      title={clash ? "مشترك مع بطاقة أخرى!" : ""}
                    >
                      {KIND_LABEL[kind] ?? kind}={value.length > 18 ? `${value.slice(0, 18)}…` : value}
                      {clash ? " ⚠️" : ""}
                    </code>
                  </span>
                );
              })}
            </>
          )}
        </span>
      )}
    </span>
  );
}

export default IdentityDebugBadge;
