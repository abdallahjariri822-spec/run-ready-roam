import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/admin-domain-guide")({
  beforeLoad: () => {
    throw notFound();
  },
  component: () => null,
});
