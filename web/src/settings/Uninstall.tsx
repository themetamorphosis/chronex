import { useEffect, useState } from "react";
import { getOwnFolder, uninstall } from "../api";
import { forget } from "../memory";

/** In front of everything, and nothing else can be used meanwhile. */
const show = (box: HTMLDialogElement | null) => box?.showModal();

/** Deletes the ready-made program with everything it keeps. Shows nothing where that isn't possible. */
export function Uninstall({ onGone }: { onGone: (left: string[]) => void }) {
  const [folder, setFolder] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  // Without an answer there is nothing to offer. Whatever is wrong shows elsewhere.
  useEffect(() => void getOwnFolder().then(({ folder }) => setFolder(folder), () => {}), []);
  if (folder === null) return null;

  const go = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { left } = await uninstall();
      forget();
      onGone(left);
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <button className="pick uninstall" aria-haspopup="dialog" onClick={() => setAsking(true)}>
        Uninstall chronex
      </button>
      {asking && (
        <dialog
          ref={show}
          className="uninstalling"
          aria-label="Uninstall chronex"
          // Escape closes only this box, not the window behind it.
          onKeyDown={(e) => e.stopPropagation()}
          onCancel={(e) => busy && e.preventDefault()}
          onClose={() => setAsking(false)}
        >
          <h2>Uninstall chronex?</h2>
          <p>This deletes from your computer:</p>
          <ul>
            <li>the program and its icons</li>
            <li>all downloaded prices</li>
            <li>all your sessions, trades and drawings</li>
          </ul>
          <p>
            <b>It can't be undone.</b>
          </p>
          <p className="folder">Prices and saved work are in {folder}</p>
          {problem && <p className="refused">{problem}</p>}
          <div>
            <button className="pick" autoFocus disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button className="pick active" disabled={busy} onClick={() => void go()}>
              {busy ? "Deleting…" : "Uninstall"}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}

/** Instead of the app, which has ended. */
export function Gone({ left }: { left: string[] }) {
  return (
    <main className="gone">
      <h1>{left.length ? "chronex has ended, but something is left" : "chronex is uninstalled"}</h1>
      {left.length > 0 && (
        <>
          <p>Delete this yourself:</p>
          {left.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </>
      )}
      <p>You can close this tab.</p>
    </main>
  );
}
