import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/admin-domain-settings")({
  beforeLoad: () => {
    throw notFound();
  },
  component: () => null,
});
