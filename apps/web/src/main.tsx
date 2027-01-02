import "./polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/geist";
import "./styles.css";
import "./polish.css";
import "./next/next.css";
import { App } from "./App";
import { ErrorBoundary, reloadForNewBuild } from "./boundary";
import { watchErrors } from "./report";

/**
 * After a new deploy, a page left open asks for code chunks of the build it was loaded with, which no longer exist, and
 * crashes. Reload once onto the new build instead.
 */
watchErrors();

window.addEventListener("vite:preloadError", (e) => {
  if (reloadForNewBuild()) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
