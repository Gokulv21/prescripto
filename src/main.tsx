import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { initPwaAutoUpdate } from "./lib/pwaAutoUpdate";

initPwaAutoUpdate();

createRoot(document.getElementById("root")!).render(
  <App />
);
