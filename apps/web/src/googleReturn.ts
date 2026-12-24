/**
 * The way back from Google (kept out of google.tsx so that asking doesn't load Privy's code). Google's sign-in leaves
 * the page and returns to the same address with Privy's code in it; what the sign-in was for is kept in the tab.
 */
const KEY = "cloak.google.for";

/** True when this page load is the return from a Google sign-in. Read once, before Privy tidies the address. */
export const googleReturning = (): boolean => {
  const q = new URLSearchParams(location.search);
  return q.get("privy_oauth_provider") === "google" && !!q.get("privy_oauth_code") && !!q.get("privy_oauth_state");
};

/** Called as the sign-in starts: `private` when it's to open the private account, not only to connect a wallet. */
export const googleLeaving = (forPrivate: boolean): void => {
  try {
    sessionStorage.setItem(KEY, forPrivate ? "private" : "wallet");
  } catch {}
};

/** What the sign-in was for, read once. Without a record (no storage), opening the private account. */
export const googleWasForPrivate = (): boolean => {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return v !== "wallet";
  } catch {
    return true;
  }
};
