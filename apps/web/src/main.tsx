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

/** A page that throws shows a way back instead of a blank screen (review U-3). Nothing on chain depends on the page. */
class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(e);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ maxWidth: 440, margin: "18vh auto", padding: "0 16px", textAlign: "center" }}>
        <h2>This page hit an error</h2>
        <p className="note">Your balances aren't affected. Reload to carry on.</p>
        <button className="btn btn-ink" onClick={() => location.reload()}>Reload</button>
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
