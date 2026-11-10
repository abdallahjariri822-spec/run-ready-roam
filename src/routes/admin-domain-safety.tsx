import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/admin-domain-safety")({
  beforeLoad: () => {
    throw notFound();
  },
  component: () => null,
});
