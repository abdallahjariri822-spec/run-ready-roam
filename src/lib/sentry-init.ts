/**
 * تهيئة Sentry الاختيارية لواجهة /mafia911.
 * تفعّل فقط عند وجود VITE_SENTRY_DSN، وتُرفق build id وdeployment ID
 * كسياق لكل حدث لتسهيل التشخيص.
 *
 * يستدعى مرة واحدة من __root.tsx على العميل.
 */
import * as Sentry from "@sentry/react";

let inited = false;

export function initSentryOnce() {
  if (inited) return;
  if (typeof window === "undefined") return;
  const dsn = (import.meta.env.VITE_SENTRY_DSN as string | undefined) ?? "";
  if (!dsn) return;

  const buildId =
    (import.meta.env.VITE_BUILD_ID as string | undefined) ?? "development";
  const buildTime =
    (import.meta.env.VITE_BUILD_TIME as string | undefined) ?? "";
  const deploymentId =
    (import.meta.env.VITE_DEPLOYMENT_ID as string | undefined) ?? buildId;

  Sentry.init({
    dsn,
    release: buildId,
    environment: (import.meta.env.MODE as string) || "production",
    tracesSampleRate: 0.05,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0.1,
    beforeSend(event) {
      // نمنع تسرب PII (لا رسائل بها كلمات مرور/تواريخ ميلاد/بطاقات).
      const s = JSON.stringify(event).toLowerCase();
      if (/password|otp|pan|card_number|nafath/.test(s)) return null;
      return event;
    },
  });

  Sentry.setTags({
    surface: "mafia911",
    build_id: buildId,
    deployment_id: deploymentId,
    build_time: buildTime,
  });

  inited = true;
}

export { Sentry };
