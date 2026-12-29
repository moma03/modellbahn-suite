import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { startController, unsavedWork } from "./app/controller";
import { followSuite } from "./app/suite";
import "./index.css";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element in index.html");

followSuite();
void startController();

window.addEventListener("beforeunload", (event) => {
  if (!unsavedWork()) return;
  event.preventDefault();
  event.returnValue = "";
});

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
