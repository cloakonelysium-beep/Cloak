import { useSyncExternalStore } from "react";

/** The email of the Google account signed in, for the account button. Kept in memory only and never sent anywhere. */
let email = "";
const subs = new Set<() => void>();
export function setGoogleEmail(e: string) {
  if (e === email) return;
  email = e;
  subs.forEach((f) => f());
}
export const useGoogleEmail = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => email);
