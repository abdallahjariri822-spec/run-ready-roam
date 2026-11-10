import { createFileRoute, notFound } from "@tanstack/react-router";
import { honeypotTriggerFn } from "@/lib/access-alerts.functions";

export const Route = createFileRoute("/mafia")({
  loader: async () => {
    try {
      await honeypotTriggerFn({ data: { path: "/mafia" } });
    } catch {
      /* never block 404 */
    }
    throw notFound();
  },
  component: () => null,
});
