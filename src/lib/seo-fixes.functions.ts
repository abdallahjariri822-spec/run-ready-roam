import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { requireAdmin } from "@/lib/admin-auth-middleware";

const GATEWAY_URL = "https://ai.gateway.lovable.dev";
const MODEL = "openai/gpt-6-astra";

const inputSchema = z.object({
  findings: z.string().trim().min(10, "أدخل نتائج التدقيق (10 أحرف على الأقل)").max(20000),
  siteUrl: z.string().trim().max(300).optional(),
});

const fixSchema = z.object({
  title: z.string(),
  priority: z.enum(["critical", "high", "medium", "low"]),
  category: z.string(),
  problem: z.string(),
  fix: z.string(),
  effort: z.enum(["low", "medium", "high"]),
  impact: z.enum(["low", "medium", "high"]),
});
const outputSchema = z.object({
  summary: z.string(),
  fixes: z.array(fixSchema),
});

export type SeoFix = z.infer<typeof fixSchema>;
export type SeoFixResult = { summary: string; fixes: SeoFix[] };

const PRIORITY_ORDER: Record<SeoFix["priority"], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const INSTRUCTIONS = `أنت خبير SEO تقني. ستستلم نتائج تدقيق SEO لموقع ما (قد تكون نصاً حراً أو قائمة أخطاء/تحذيرات من أداة).
حوّلها إلى قائمة إصلاحات عملية وقابلة للتنفيذ:
- كل إصلاح يعالج مشكلة محددة واحدة، بعنوان قصير.
- priority: critical (يمنع الفهرسة أو يضرّ بالموقع بشدة)، high، medium، low.
- problem: شرح موجز للمشكلة وسبب تأثيرها على الترتيب.
- fix: خطوات الإصلاح الملموسة (يمكن تضمين مقتطف كود قصير عند الحاجة).
- effort و impact: تقدير الجهد والأثر.
- category: مثل Meta tags, Performance, Indexing, Content, Links, Structured data, Mobile, Security.
- لا تخترع مشاكل غير مذكورة في النتائج. ادمج المتكرر منها.
- اكتب بالعربية، وأبقِ المصطلحات التقنية والكود بالإنجليزية.
- في summary: جملتان عن الحالة العامة وما يجب البدء به.`;

export const generateSeoFixesFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { findings: string; siteUrl?: string }) => inputSchema.parse(input))
  .handler(async ({ data }): Promise<SeoFixResult> => {
    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) throw new Error("خدمة الذكاء الاصطناعي غير مفعّلة (مفتاح LOVABLE_API_KEY مفقود).");

    const [{ createOpenAI }, { streamText, Output }, runId] = await Promise.all([
      import("@ai-sdk/openai"),
      import("ai"),
      import("@/lib/ai/run-id.server"),
    ]);

    const request = getRequest();
    const runIdFetch = runId.createLovableAiGatewayRunIdFetch(
      runId.getLovableAiGatewayRunId(request),
    );
    const provider = createOpenAI({
      baseURL: `${GATEWAY_URL}/v1`,
      apiKey,
      headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
      fetch: runIdFetch.fetch,
    });

    const prompt = `${data.siteUrl ? `الموقع: ${data.siteUrl}\n\n` : ""}نتائج التدقيق:\n"""\n${data.findings}\n"""`;

    try {
      const result = streamText({
        model: provider.responses(MODEL),
        instructions: INSTRUCTIONS,
        messages: [{ role: "user", content: prompt }],
        output: Output.object({ schema: outputSchema }),
        maxRetries: 0,
        abortSignal: request.signal,
        providerOptions: {
          openai: {
            store: false,
            forceReasoning: true,
            reasoningEffort: "medium",
            reasoningSummary: "auto",
            include: ["reasoning.encrypted_content"],
          },
        },
      });
      const out = await result.output;
      const fixes = [...out.fixes].sort(
        (a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority],
      );
      return { summary: out.summary, fixes };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[seo-fixes] gateway error", msg);
      if (/402|credit/i.test(msg)) {
        throw new Error("رصيد الذكاء الاصطناعي غير كافٍ. أضف رصيداً من Settings → Plans & credits.");
      }
      if (/429|rate/i.test(msg)) {
        throw new Error("الخدمة مشغولة حالياً، حاول بعد قليل.");
      }
      throw new Error("تعذّر توليد الإصلاحات حالياً. حاول مرة أخرى.");
    }
  });
