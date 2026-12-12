import "./polyfills";
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/geist";
import "./styles.css";
import "./polish.css";
import { App } from "./App";

/**
 * After a new deploy, a page left open asks for code chunks of the build it was loaded with, which no longer exist, and
 * crashes. Reload once onto the new build instead (at most once a minute, so a real outage can't loop).
 */
const STALE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;
function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem("cloak.reloadedForBuild") ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem("cloak.reloadedForBuild", String(Date.now()));
  } catch {}
  location.reload();
  return true;
}
window.addEventListener("vite:preloadError", (e) => {
  if (reloadForNewBuild()) e.preventDefault();
});

/** A page that throws shows a way back instead of a blank screen (review U-3). Nothing on chain depends on the page. */
class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(e);
    if (e instanceof Error && STALE.test(e.message)) reloadForNewBuild();
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ maxWidth: 440, margin: "18vh auto", padding: "0 16px", textAlign: "center" }}>
        <h2>This page hit an error</h2>
        <p className="note">Anything already sent is safe. Reload to carry on, or go back to the start.</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <button className="btn btn-ink" onClick={() => location.reload()}>Reload</button>
          <button className="btn btn-ghost" onClick={() => location.assign("/app")}>Go home</button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppBoundary>
      <App />
    </AppBoundary>
  </StrictMode>,
);
