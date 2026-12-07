import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DropTargetApp } from "./components/DropTargetApp";
import { ConfirmWindowApp } from "./components/ConfirmWindowApp";
import { ProgressWindowApp } from "./components/ProgressWindowApp";
import { CompleteWindowApp } from "./components/CompleteWindowApp";
import "./index.css";

const params = new URLSearchParams(window.location.search);
const mode = params.get("mode");

function renderModeRoot() {
  switch (mode) {
    case "drop-target":
      return <DropTargetApp />;
    case "confirm":
      return <ConfirmWindowApp />;
    case "progress":
      return <ProgressWindowApp />;
    case "complete":
      return <CompleteWindowApp />;
    default:
      return <App />;
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{renderModeRoot()}</React.StrictMode>
);
