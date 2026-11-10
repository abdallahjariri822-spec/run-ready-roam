import { createFileRoute, notFound } from "@tanstack/react-router";
import { honeypotTriggerFn } from "@/lib/access-alerts.functions";

export const Route = createFileRoute("/admin")({
  loader: async () => {
    try {
      await honeypotTriggerFn({ data: { path: "/admin" } });
    } catch {
      /* never block 404 */
    }
    throw notFound();
  },
  component: () => null,
});
