import { useEffect, useRef } from "react";
import {
  subscribeOtpCleared,
  type OtpClearedDetail,
} from "@/lib/otp-sync";

/**
 * Hook موحّد لاستقبال حدث `admin:otp-cleared`.
 * - يضمن مستمعاً وحيداً على window مهما تعدّدت المكوّنات.
 * - يستدعي أحدث نسخة من المعالج دائماً بدون إعادة الاشتراك.
 */
export function useOtpClearedSync(
  handler: (detail: OtpClearedDetail) => void,
): void {
  const ref = useRef(handler);
  ref.current = handler;

  useEffect(() => {
    const unsub = subscribeOtpCleared((detail) => ref.current(detail));
    return unsub;
  }, []);
}
