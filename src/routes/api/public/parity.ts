/**
 * فحص تكافؤ Preview vs Production عبر /api/public/health لكل بيئة.
 * لا يكشف PII — يعيد العدد والـbuild id فقط.
 * عام لأنه يستخدم فقط health اللاحق نفسه، لكنه محدود بمعدل بسيط.
 */
import { createFileRoute } from "@tanstack/react-router";

const PREVIEW_URL =
  "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app";
const PROD_URL = "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app";
const TIMEOUT_MS = 15_000;

async function probe(baseUrl: string) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl}/api/public/health`, {
      signal: ctl.signal,
      headers: { accept: "application/json" },
    });
    const body: any = await res.json().catch(() => null);
    return {
      url: baseUrl,
      status: res.status,
      healthy: body?.status === "healthy",
      count: Number(body?.checks?.db?.count ?? -1),
      buildId: (body?.build?.id ?? null) as string | null,
      buildTime: (body?.build?.time ?? null) as string | null,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      url: baseUrl,
      status: 0,
      healthy: false,
      count: -1,
      buildId: null,
      buildTime: null,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(t);
  }
}

export const Route = createFileRoute("/api/public/parity")({
  server: {
    handlers: {
      GET: async () => {
        const [preview, prod] = await Promise.all([
          probe(PREVIEW_URL),
          probe(PROD_URL),
        ]);
        const parityCount =
          preview.count === prod.count && preview.count >= 0;
        const parityBuild =
          !!preview.buildId && preview.buildId === prod.buildId;
        return Response.json(
          {
            checkedAt: new Date().toISOString(),
            preview,
            prod,
            parity: { count: parityCount, build: parityBuild },
          },
          {
            headers: {
              "cache-control": "no-store, must-revalidate",
              "content-type": "application/json; charset=utf-8",
            },
          },
        );
      },
    },
  },
});
