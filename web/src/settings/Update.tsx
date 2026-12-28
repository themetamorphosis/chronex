import { useEffect, useState } from "react";
import { checkUpdate, installUpdate, runningVersion } from "../api";

const show = (box: HTMLDialogElement | null) => box?.showModal();
const wait = (ms: number) => new Promise((done) => window.setTimeout(done, ms));

export function Update() {
  const [version, setVersion] = useState<string | null>(null);
  const [dismissed, dismiss] = useState<string>();
  const [stage, setStage] = useState<"download" | "restart">();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let active = true;
    const check = () => void checkUpdate().then(({ version }) => {
      if (active) setVersion(version);
    }, () => {});
    check();
    const timer = window.setInterval(check, 60 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!version || dismissed === version) return null;

  const install = async () => {
    setProblem(undefined);
    setStage("download");
    try {
      await installUpdate(version);
      setStage("restart");
      const ends = Date.now() + 120_000;
      while (Date.now() < ends) {
        await wait(1000);
        const running = await runningVersion().catch(() => null);
        if (running?.version === version) {
          window.location.reload();
          return;
        }
      }
      throw new Error("Chronex didn't finish restarting. Reopen it from its icon or download the release.");
    } catch (error) {
      setProblem((error as Error).message);
      setStage(undefined);
    }
  };

  return (
    <dialog
      ref={show}
      className="app-update"
      aria-labelledby="app-update-title"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => { if (stage) event.preventDefault(); }}
      onClose={() => dismiss(version)}
    >
      <h2 id="app-update-title">Chronex {version} is available</h2>
      <p>Download and install the update here. Chronex will restart and reopen this page.</p>
      {stage && <p role="status">{stage === "download" ? "Downloading and verifying…" : "Restarting Chronex…"}</p>}
      {problem && (
        <p role="alert">
          {problem} <a href={`https://github.com/themetamorphosis/chronex/releases/tag/v${version}`} target="_blank" rel="noreferrer">Open the release</a>
        </p>
      )}
      <div>
        <button className="pick" autoFocus disabled={!!stage} onClick={() => dismiss(version)}>Later</button>
        <button className="pick active" disabled={!!stage} onClick={() => void install()}>Install update</button>
      </div>
    </dialog>
  );
}
