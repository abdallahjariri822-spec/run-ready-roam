import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/build-info")({
  server: {
    handlers: {
      GET: async () =>
        Response.json(
          {
            buildId: import.meta.env.VITE_BUILD_ID ?? "development",
            checkedAt: new Date().toISOString(),
          },
          {
            headers: {
              "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
              pragma: "no-cache",
            },
          },
        ),
    },
  },
});
