/**
 * Reserved-size skeletons used across dashboard pages so the surface never
 * shifts between "empty" → "loaded". Every skeleton MUST render the same
 * bounding box the real content will occupy.
 */
import type { CSSProperties } from "react";

const SKEL: CSSProperties = {
  backgroundColor: "var(--admin-bg-input)",
};

export function TableRowSkeleton({ cols = 4 }: { cols?: number }) {
  return (
    <tr className="border-b" style={{ borderColor: "var(--admin-border)" }}>
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} className="p-2">
          <div className="skel h-4 w-full rounded" style={SKEL} />
        </td>
      ))}
    </tr>
  );
}

export function TableSkeleton({ rows = 8, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <table className="w-full text-fs-sm" aria-busy="true">
      <tbody>
        {Array.from({ length: rows }).map((_, i) => (
          <TableRowSkeleton key={i} cols={cols} />
        ))}
      </tbody>
    </table>
  );
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <ul className="space-y-2" aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => (
        <li
          key={i}
          className="skel h-12 rounded-lg"
          style={{ ...SKEL, border: "1px solid var(--admin-border)" }}
        />
      ))}
    </ul>
  );
}
