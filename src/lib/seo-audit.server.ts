// Server-only SEO audit logic. Fetches sitemap.xml and verifies every URL:
// - robots.txt accessible
// - canonical present and on canonical host
// - og:type=blog
// - JSON-LD includes Blog
// - no insurance-classification schema (InsuranceAgency / FinancialService / LocalBusiness)

const UA = "Mozilla/5.0 (compatible; SiteSEOAuditBot/1.0)";

interface PageCheck {
  url: string;
  status: number;
  ok: boolean;
  issues: string[];
  blog_signals: number;
  title?: string;
  og_type?: string | null;
  canonical?: string | null;
  jsonld_types?: string[];
}

export interface AuditResult {
  ran_at: string;
  target_host: string;
  pages_checked: number;
  passed: boolean;
  issues_count: number;
  summary: {
    robots_ok: boolean;
    sitemap_ok: boolean;
    sitemap_urls: number;
    pages_passed: number;
    pages_failed: number;
  };
  page_results: PageCheck[];
}

const FORBIDDEN_SCHEMA = ["InsuranceAgency", "FinancialService", "LocalBusiness"];

function extractMeta(html: string, key: string, attr: "name" | "property"): string | null {
  const re = new RegExp(`<meta[^>]+${attr}=["']${key}["'][^>]*content=["']([^"']*)["']`, "i");
  const m = html.match(re);
  if (m) return m[1];
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*${attr}=["']${key}["']`, "i");
  const m2 = html.match(re2);
  return m2 ? m2[1] : null;
}

function extractTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  return m ? m[1].trim() : null;
}

function extractCanonical(html: string): string | null {
  const m = html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']*)["']/i);
  return m ? m[1] : null;
}

function extractJsonLdTypes(html: string): string[] {
  const types: string[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    try {
      const obj = JSON.parse(match[1].trim());
      const items = Array.isArray(obj) ? obj : obj["@graph"] ? obj["@graph"] : [obj];
      for (const it of items) {
        if (it && typeof it === "object" && it["@type"]) {
          types.push(String(it["@type"]));
        }
      }
    } catch {
      /* ignore parse failures */
    }
  }
  return types;
}

async function fetchText(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  const body = await res.text();
  return { status: res.status, body };
}

function parseSitemapUrls(xml: string): string[] {
  const urls: string[] = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) urls.push(m[1]);
  return urls;
}

async function checkPage(url: string, canonicalHost: string): Promise<PageCheck> {
  const issues: string[] = [];
  let signals = 0;
  let status = 0;
  let title: string | null = null;
  let ogType: string | null = null;
  let canonical: string | null = null;
  let jsonldTypes: string[] = [];

  try {
    const r = await fetchText(url);
    status = r.status;
    if (r.status !== 200) {
      issues.push(`HTTP ${r.status}`);
      return { url, status, ok: false, issues, blog_signals: 0 };
    }

    title = extractTitle(r.body);
    ogType = extractMeta(r.body, "og:type", "property");
    canonical = extractCanonical(r.body);
    jsonldTypes = extractJsonLdTypes(r.body);

    if (!title) issues.push("missing <title>");
    if (!extractMeta(r.body, "description", "name")) issues.push("missing meta description");
    if (ogType !== "blog" && ogType !== "article") {
      issues.push(`og:type='${ogType ?? "missing"}' (expected blog/article)`);
    } else {
      signals += 2;
    }
    if (!canonical) {
      issues.push("missing canonical");
    } else if (canonicalHost && !canonical.includes(canonicalHost)) {
      issues.push(`canonical points to wrong host: ${canonical}`);
    } else {
      signals += 1;
    }

    if (jsonldTypes.includes("Blog")) signals += 5;
    else issues.push("JSON-LD has no Blog type");

    for (const bad of FORBIDDEN_SCHEMA) {
      if (jsonldTypes.includes(bad) || r.body.includes(`"@type":"${bad}"`)) {
        issues.push(`forbidden schema: ${bad}`);
      }
    }
  } catch (e) {
    issues.push(`fetch failed: ${(e as Error).message}`);
  }

  return {
    url,
    status,
    ok: issues.length === 0,
    issues,
    blog_signals: signals,
    title: title ?? undefined,
    og_type: ogType,
    canonical,
    jsonld_types: jsonldTypes,
  };
}

export async function runAudit(canonicalHost: string): Promise<AuditResult> {
  const origin = `https://${canonicalHost}`;
  const ranAt = new Date().toISOString();

  // robots.txt
  let robotsOk = false;
  try {
    const r = await fetchText(`${origin}/robots.txt`);
    robotsOk = r.status === 200 && /Allow:\s*\/(\s|$)/i.test(r.body);
  } catch {
    /* ignore */
  }

  // sitemap.xml
  let sitemapOk = false;
  let urls: string[] = [];
  try {
    const r = await fetchText(`${origin}/sitemap.xml`);
    sitemapOk = r.status === 200;
    if (sitemapOk) urls = parseSitemapUrls(r.body);
  } catch {
    /* ignore */
  }

  // Always at least check homepage
  if (urls.length === 0) urls = [`${origin}/`];

  // Cap pages to avoid runaway audits
  const capped = urls.slice(0, 50);
  const pageResults = await Promise.all(capped.map((u) => checkPage(u, canonicalHost)));

  const pagesPassed = pageResults.filter((p) => p.ok).length;
  const pagesFailed = pageResults.length - pagesPassed;
  const issuesCount =
    pageResults.reduce((acc, p) => acc + p.issues.length, 0) +
    (robotsOk ? 0 : 1) +
    (sitemapOk ? 0 : 1);

  const passed = robotsOk && sitemapOk && pagesFailed === 0;

  return {
    ran_at: ranAt,
    target_host: canonicalHost,
    pages_checked: pageResults.length,
    passed,
    issues_count: issuesCount,
    summary: {
      robots_ok: robotsOk,
      sitemap_ok: sitemapOk,
      sitemap_urls: urls.length,
      pages_passed: pagesPassed,
      pages_failed: pagesFailed,
    },
    page_results: pageResults,
  };
}
