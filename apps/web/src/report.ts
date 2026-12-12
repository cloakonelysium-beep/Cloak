/**
 * Crash reports: when a page breaks, a short anonymous note goes to /api/errors so crashes show up in the logs instead
 * of only in complaints. The note holds the error text, the page's path (never its # or ?, which can carry payment
 * links), the browser and the network. Wallet addresses and long hex in the text are cut before it leaves the page,
 * and the server cuts them again. Best effort: a report that can't be sent is dropped.
 */
import { CHAIN_ID } from "./config";

const MAX_PER_PAGE = 5;
let sent = 0;
const seen = new Set<string>();

/** What a person chose, not a crash: a rejected signature, a closed wallet window. */
const NOT_A_CRASH = /user rejected|user denied|rejected the request|user cancel|request already pending|ResizeObserver loop/i;

// long hex (addresses, keys, secrets) and receive addresses (gloamr1. and gloamr2.) never leave the page
const redact = (s: string) => s.replace(/0x[0-9a-fA-F]{40,}/g, "0x…").replace(/gloamr\d\.[A-Za-z0-9_-]+/g, "gloamr…").replace(/gloam1\.[\w-]+/g, "gloam1…").replace(/#[cv][0-9A-Za-z_-]{20,}/g, "#…").replace(/\d{20,}/g, "…").slice(0, 1000);

export function reportError(e: unknown, where: string) {
  try {
    const err = e instanceof Error ? e : new Error(typeof e === "string" ? e : JSON.stringify(e) ?? String(e));
    const message = redact(err.message || String(err));
    if (!message || NOT_A_CRASH.test(message)) return;
    const key = `${where}:${message}`;
    if (seen.has(key) || sent >= MAX_PER_PAGE) return;
    seen.add(key);
    sent++;
    const body = JSON.stringify({
      message,
      stack: redact(err.stack ?? "").slice(0, 2000),
      where,
      path: location.pathname,
      chain: CHAIN_ID,
      ua: navigator.userAgent.slice(0, 200),
      online: navigator.onLine,
    });
    const blob = new Blob([body], { type: "application/json" });
    if (!navigator.sendBeacon?.("/api/errors", blob)) fetch("/api/errors", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
  } catch {
    /* reporting must never break the page */
  }
}

/** Errors outside React's tree: event handlers, timers, promises nobody awaited. */
export function watchErrors() {
  window.addEventListener("error", (ev) => reportError(ev.error ?? ev.message, "window"));
  window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason, "promise"));
}
