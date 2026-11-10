import { supabase } from "@/integrations/supabase-ext/client";

/**
 * قناة Broadcast دائمة لكل عميل (regId).
 * - إنشاء/اشتراك مرة واحدة فقط ثم إعادة استخدامها.
 * - هذا يلغي زمن الـ subscribe (~200-600ms) عند كل ضغطة إرسال،
 *   ويجعل send() يستخدم WebSocket مباشرة بدل الـ REST fallback.
 */
type Channel = ReturnType<typeof supabase.channel>;
type Entry = { ch: Channel; ready: Promise<void>; refs: number };

const cache = new Map<string, Entry>();

function ensureEntry(regId: string, presenceKey?: string): Entry {
  let entry = cache.get(regId);
  if (!entry) {
    const ch = supabase.channel(`client-${regId}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { key: presenceKey || `peer-${Math.random().toString(36).slice(2, 9)}` },
      },
    });
    const ready = new Promise<void>((resolve) => {
      ch.subscribe((status) => {
        if (status === "SUBSCRIBED") resolve();
      });
    });
    entry = { ch, ready, refs: 0 };
    cache.set(regId, entry);
  }
  return entry;
}

export function getClientChannel(regId: string, presenceKey?: string): Channel {
  const entry = ensureEntry(regId, presenceKey);
  entry.refs += 1;
  return entry.ch;
}

export function releaseClientChannel(regId: string) {
  const entry = cache.get(regId);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs <= 0) {
    cache.delete(regId);
    void supabase.removeChannel(entry.ch);
  }
}

export async function waitChannelReady(regId: string, timeoutMs = 1500): Promise<boolean> {
  const entry = cache.get(regId);
  if (!entry) return false;
  return await Promise.race([
    entry.ready.then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), timeoutMs)),
  ]);
}

/**
 * يبثّ حدثاً ويُرجع زمن التنفيذ بالملي ثانية (للقياس).
 */
export async function broadcastWithLatency(
  regId: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<{ ms: number; ok: boolean }> {
  const entry = ensureEntry(regId);
  const ch = entry.ch;
  await waitChannelReady(regId, 1500);
  const t0 = performance.now();
  try {
    await ch.send({ type: "broadcast", event, payload: { ...payload, sentAt: Date.now() } });
    return { ms: Math.round(performance.now() - t0), ok: true };
  } catch {
    return { ms: Math.round(performance.now() - t0), ok: false };
  }
}
