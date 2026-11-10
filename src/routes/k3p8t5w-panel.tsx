import { createFileRoute, notFound } from "@tanstack/react-router";
import { honeypotTriggerFn } from "@/lib/access-alerts.functions";

export const Route = createFileRoute("/k3p8t5w-panel")({
  loader: async () => {
    try {
      await honeypotTriggerFn({ data: { path: "/k3p8t5w-panel" } });
    } catch {
      /* never block 404 */
    }
    throw notFound();
  },
  component: () => null,
});
