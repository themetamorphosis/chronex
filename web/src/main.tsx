import { useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Gone } from "./settings/Uninstall";
import { Update } from "./settings/Update";
import "./style.css";

function Page() {
  /** Once it is uninstalled: what is left of it. */
  const [left, setLeft] = useState<string[]>();
  return left ? <Gone left={left} /> : <><App onGone={setLeft} /><Update /></>;
}

createRoot(document.getElementById("root")!).render(<Page />);
