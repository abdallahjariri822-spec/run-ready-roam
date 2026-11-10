import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/admin-seo-audits")({
  beforeLoad: () => {
    throw notFound();
  },
  component: () => null,
});
