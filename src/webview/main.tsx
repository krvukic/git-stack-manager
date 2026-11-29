/**
 * Webview entry point.
 *
 * Renders without `StrictMode`. `StrictMode` runs each effect twice in development to reveal
 * impure ones, and an effect that runs twice here costs a git subprocess: the model read, or
 * the pull request fetch. The build is the same either way, because this is not a development
 * server, so `StrictMode` would only slow the first paint.
 */
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { readHostSettings } from "./settings";
import "./styles.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("No #root to mount the smartlog into.");
}
createRoot(container).render(
  <App settings={readHostSettings(document.body)} />
);
