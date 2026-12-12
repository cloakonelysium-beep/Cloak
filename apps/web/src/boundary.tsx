import { Component, type ReactNode } from "react";
import { reportError } from "./report";

/** A chunk of an older build that no longer exists after a deploy. */
export const STALE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;

// the guard lives here too, so a browser that blocks sessionStorage can't reload in a loop
let lastReload = 0;
/** Reload once onto the new build (at most once a minute, so a real outage can't loop). */
export function reloadForNewBuild(): boolean {
  let last = lastReload;
  try {
    last = Math.max(last, Number(sessionStorage.getItem("cloak.reloadedForBuild") ?? 0));
  } catch {}
  if (Date.now() - last < 60_000) return false;
  lastReload = Date.now();
  try {
    sessionStorage.setItem("cloak.reloadedForBuild", String(lastReload));
  } catch {}
  location.reload();
  return true;
}

/**
 * The saved copies of public lists (launches, markets) only speed up a visit. One in a shape this build doesn't expect
 * would break its page on every load, so a page error drops them and Reload starts clean.
 */
function dropSavedLists() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("cloak.cache.")) localStorage.removeItem(k);
  } catch {}
}

/**
 * A page that throws shows a way back instead of a blank screen (review U-3). Nothing on chain depends on the page.
 * Around one page (inside the menu) it resets when the address changes, so the menu keeps working.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; at?: string }, { failed: boolean; at?: string }> {
  state = { failed: false, at: this.props.at };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(p: { at?: string }, s: { failed: boolean; at?: string }) {
    return p.at !== s.at ? { failed: false, at: p.at } : null;
  }
  componentDidCatch(e: unknown) {
    console.error(e);
    if (!(e instanceof Error && STALE.test(e.message))) reportError(e, this.props.at === undefined ? "app" : "page");
    dropSavedLists();
    if (e instanceof Error && STALE.test(e.message)) reloadForNewBuild();
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ maxWidth: 440, margin: this.props.at === undefined ? "18vh auto" : "10vh auto", padding: "0 16px", textAlign: "center" }}>
        <h2>This page hit an error</h2>
        <p className="note">Anything already sent is safe. Reload to carry on, or go back to the start.</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <button className="btn btn-ink" onClick={() => location.reload()}>Reload</button>
          <button className="btn btn-ghost" onClick={() => location.assign("/")}>Go home</button>
        </div>
      </div>
    );
  }
}
