import { toast } from "sonner";

export interface ActionFeedbackOptions {
  /** نص التنبيه الذي يظهر عند بدء الضغطة */
  start: string;
  /** نص النجاح — يُستبدل إن أُعيد */
  success?: string;
  /** نص الخطأ — يُستبدل إن أُعيد */
  error?: string;
  /** مدة بقاء تنبيه النجاح (ms) */
  successDuration?: number;
}

/**
 ينفذ دالة async مع تنبيه لحظي (toast) يبدأ فور الضغطة،
 ويُحدّث ليُظهر النجاح أو الخطأ عند الانتهاء.
 */
export async function withActionFeedback<T>(
  fn: () => Promise<T>,
  opts: ActionFeedbackOptions,
): Promise<T> {
  const id = toast.loading(opts.start, {
    position: "bottom-center",
    closeButton: false,
  });
  try {
    const result = await fn();
    toast.success(opts.success ?? "تم التنفيذ", {
      id,
      position: "bottom-center",
      duration: opts.successDuration ?? 2000,
    });
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    toast.error(opts.error ?? `فشل: ${msg}`, {
      id,
      position: "bottom-center",
      duration: 4000,
    });
    throw e;
  }
}
