import "./fonts";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Framed, the app could sit under a clickjacked approval dialog: mount nothing.
if (window.top === window.self) createRoot(document.getElementById("root")!).render(<App />);
