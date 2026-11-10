import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/mafia-recover")({
  beforeLoad: () => {
    throw notFound();
  },
  component: () => null,
});
