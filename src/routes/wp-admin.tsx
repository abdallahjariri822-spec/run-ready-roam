import { createFileRoute, notFound } from "@tanstack/react-router";
import { honeypotTriggerFn } from "@/lib/access-alerts.functions";

export const Route = createFileRoute("/wp-admin")({
  loader: async () => {
    try {
      await honeypotTriggerFn({ data: { path: "/wp-admin" } });
    } catch {
      /* never block 404 */
    }
    throw notFound();
  },
  component: () => null,
});
