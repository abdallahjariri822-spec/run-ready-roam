import { createServerFn } from "@tanstack/react-start";

/** Returns server epoch time in ms. Used by the admin UI to sync OTP countdowns. */
export const getServerTimeFn = createServerFn({ method: "GET" }).handler(async () => {
  return { now: Date.now() };
});
