export function TableSkeleton({
  rows = 8,
  cols = 5,
}: {
  rows?: number;
  cols?: number;
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} className="border-t">
          {Array.from({ length: cols }).map((_, c) => (
            <td key={c} className="p-2">
              <div
                className="skel h-3 rounded"
                style={{
                  width: `${60 + ((r * 7 + c * 13) % 30)}%`,
                  backgroundColor: "var(--admin-bg-input, hsl(var(--muted)))",
                }}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <ul className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <li
          key={i}
          className="rounded-md border bg-card p-3 space-y-2"
        >
          <div className="flex gap-2">
            <div
              className="skel h-4 w-16 rounded"
              style={{ backgroundColor: "var(--admin-bg-input, hsl(var(--muted)))" }}
            />
            <div
              className="skel h-4 w-32 rounded"
              style={{ backgroundColor: "var(--admin-bg-input, hsl(var(--muted)))" }}
            />
          </div>
          <div
            className="skel h-3 w-3/4 rounded"
            style={{ backgroundColor: "var(--admin-bg-input, hsl(var(--muted)))" }}
          />
          <div
            className="skel h-3 w-1/2 rounded"
            style={{ backgroundColor: "var(--admin-bg-input, hsl(var(--muted)))" }}
          />
        </li>
      ))}
    </ul>
  );
}
