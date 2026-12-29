import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../Icon";
import { DRAWINGS_HIDDEN, DRAWINGS_SHOWN, LOCKED, UNLOCKED, TRASH } from "../icons";
import { label } from "../intervals";
import type { Drawings } from "./Drawings";
import type { Drawing, Style } from "./model";
import { toolOf } from "./tools";
import "./drawingManager.css";

export type Panel = "Settings" | "Text" | "Visibility" | "Templates";
const visibility = "M5 14a9 9 0 1 0 18 0 9 9 0 0 0-18 0M14 8v6l4 3";
const templates = "M5 5h7v7H5zM16 5h7v7h-7zM5 16h7v7H5zM19.5 16v7M16 19.5h7";
export const TREE = "M4 10l10-5 10 5-10 5zM4 14l10 5 10-5M4 18l10 5 10-5";

export function ManagementButtons({ open }: { open: (panel: Panel) => void }) {
  return <>
    <button className="tool" title="Drawing templates" onClick={() => open("Templates")}><Icon path={templates} /></button>
    <button className="tool" title="Timeframe visibility" onClick={() => open("Visibility")}><Icon path={visibility} /></button>
  </>;
}

export function DrawingDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const panel = ref.current!;
    panel.showModal();
    panel.focus();
    return () => panel.close();
  }, []);
  return <dialog ref={ref} className="rectangle-settings drawing-dialog" aria-label={title} onCancel={close}
    onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === ref.current) close(); }}>
    <div className="rect-panel">
      <header>{title}
        <button title="Close" onClick={close}>
          <svg width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" strokeWidth="1.4"><path d="M4 4l14 14M18 4 4 18"/></svg>
        </button>
      </header>
      {children}
    </div>
  </dialog>;
}

const units = { m: "Minutes", h: "Hours", D: "Days", W: "Weeks", M: "Months" };
type ManagerProps = { drawings: Drawings; list: Drawing[]; close: () => void };

export function Visibility({ drawings, list, tf, close }: ManagerProps & { tf: string }) {
  const [hidden, setHidden] = useState(list[0].style.hiddenUnits ?? []);
  const choose = (range?: NonNullable<Style["interval"]>["range"], hiddenUnits?: string[]) => {
    drawings.styleMany(list, { interval: range ? { tf, range } : undefined, hiddenUnits });
    close();
  };
  const current = label(tf);
  const rule = list[0].style.interval;
  return <DrawingDialog title="Timeframe visibility" close={close}>
    <div className="draw-presets">
      <button onClick={() => choose()}>All intervals</button>
      <button onClick={() => choose("only")}>{current} only</button>
      <button onClick={() => choose("below")}>{current} and below</button>
      <button onClick={() => choose("above")}>{current} and above</button>
    </div>
    {rule && <p className="draw-muted">Currently on {label(rule.tf)} {rule.range === "only" ? "only" : "and " + rule.range}</p>}
    <div className="draw-units">
      {Object.entries(units).map(([key, title]) => <label key={key}>
        <input type="checkbox" checked={!hidden.includes(key)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((u) => u !== key) : [...hidden, key])}/>{title}
      </label>)}
    </div>
    <footer><span/><button onClick={close}>Cancel</button><button className="rect-save" disabled={hidden.length === 5} onClick={() => choose(undefined, hidden)}>Apply units</button></footer>
  </DrawingDialog>;
}

export function Templates({ drawings, list, close }: ManagerProps) {
  const [name, setName] = useState("");
  const tool = list[0].tool;
  const saved = drawings.options.templates;
  const matching = saved.filter((t) => t.tool === tool);
  const mixed = list.some((d) => d.tool !== tool);
  const locked = list.some(drawings.isLocked);
  return <DrawingDialog title="Drawing templates" close={close}>
    {mixed ? <p>Select drawings of the same type to apply a template together.</p> : <>
      <p className="draw-muted">{toolOf(tool)?.title} · {list.length} selected</p>
      <form className="draw-save" onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) { drawings.saveTemplate(name.trim(), list[0]); setName(""); }
      }}>
        <input type="text" aria-label="Template name" placeholder="Template name" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} />
        <button disabled={!name.trim()}>{matching.some((t) => t.name === name.trim()) ? "Replace" : "Save"}</button>
      </form>
      {list.length > 1 && <p className="draw-muted">Save uses the backmost selected drawing. Applying changes all selected drawings.</p>}
      <div className="draw-saved">
        {matching.map((t) => <div key={t.name}>
          <button disabled={locked} title={"Apply " + t.name} onClick={() => { drawings.applyTemplate(list, t); close(); }}>
            <i style={{ background: t.style.fill?.color ?? (t.style.color === "auto" ? "currentColor" : t.style.color) }} />{t.name}
          </button>
          <button title={"Delete " + t.name} onClick={() => drawings.set({ templates: saved.filter((item) => item !== t) })}><Icon path={TRASH}/></button>
        </div>)}
      </div>
      {!matching.length && <p className="draw-muted">No saved templates for this tool.</p>}
      {locked && <p>Unlock selected drawings to apply a template.</p>}
    </>}
  </DrawingDialog>;
}

export const ORDER = { front: "Bring to front", forward: "Bring forward", backward: "Send backward", back: "Send to back" };
export const directions = Object.keys(ORDER) as (keyof typeof ORDER)[];
const orderIcons = {
  front: "M6 6h16M14 22V10m-6 6 6-6 6 6", forward: "M14 22V7m-6 6 6-6 6 6",
  backward: "M14 6v15m-6-6 6 6 6-6", back: "M6 22h16M14 6v12m-6-6 6 6 6-6",
};
const directory = "M4 7h8l3 3h9v12H4z";
const ungroupIcon = "M4 4h8v8H4zM16 16h8v8h-8zM17 10l5-5m-5 0h5v5M11 18l-5 5m0-5v5h5";

export function ObjectTree({ drawings, open }: { drawings: Drawings; open: (panel: Panel) => void }) {
  const [folded, setFolded] = useState<string[]>([]);
  const [editing, setEditing] = useState<string>();
  const [drag, setDrag] = useState<Drawing[]>([]);
  const list = drawings.chosen;
  const layers = [...drawings.list].reverse();
  const seen = new Set<string>();
  const grouped = list.some((d) => d.style.group);
  const row = (items: Drawing[], folder = false) => {
    const first = items[0];
    const group = first.style.group;
    const key = folder ? group!.id : first.id;
    const title = folder ? group!.name : first.style.name || first.style.text || toolOf(first.tool)!.title;
    const active = items.every((d) => drawings.selection.has(d.id));
    const hidden = items.every((d) => d.style.hidden);
    const locked = items.every((d) => d.locked);
    const toggle = () => setFolded(folded.includes(key) ? folded.filter((id) => id !== key) : [...folded, key]);
    return <div key={key} className={"tree-row" + (group && !folder ? " child" : "") + (active ? " selected" : "")}
      draggable={!editing} onDragStart={(e) => { e.dataTransfer.setData("text/plain", key); setDrag(active ? list : items); }}
      onDragEnd={() => setDrag([])} onDragOver={(e) => { if (drag.length) e.preventDefault(); }}
      onDrop={(e) => {
        e.preventDefault();
        if (!drag.length) return;
        const r = e.currentTarget.getBoundingClientRect();
        const above = e.clientY < r.top + r.height / 2;
        drawings.reorder(drag, above ? "front" : "back", above ? first.id : items.at(-1)!.id);
        setDrag([]);
      }}>
      {folder && <button title={folded.includes(key) ? "Expand group" : "Collapse group"} onClick={toggle}>{folded.includes(key) ? "›" : "⌄"}</button>}
      {editing === key ? <input autoFocus aria-label="Rename" defaultValue={title} maxLength={60}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") { e.currentTarget.value = title; e.currentTarget.blur(); }
        }}
        onBlur={(e) => {
          const name = e.target.value.trim();
          if (name && name !== title) drawings.styleMany(items, folder ? { group: { id: key, name } } : { name });
          setEditing(undefined);
        }}/> :
        <button className="tree-name" title={title} aria-pressed={active}
          onClick={(e) => {
            drawings.pick();
            const multi = e.ctrlKey || e.metaKey;
            if (folder) drawings.selectObject(first, multi);
            else if (multi) drawings.toggle(first.id);
            else drawings.select(first.id);
          }}
          onDoubleClick={() => setEditing(key)}>
          <Icon path={folder ? directory : toolOf(first.tool)!.icon}/><span>{title}</span>
        </button>}
      <button title={hidden ? "Show" : "Hide"} onClick={() => drawings.styleMany(items, { hidden: !hidden })}><Icon path={hidden ? DRAWINGS_HIDDEN : DRAWINGS_SHOWN}/></button>
      <button title={locked ? "Unlock" : "Lock"} disabled={drawings.options.lockAll} onClick={() => drawings.update(items, (d) => ({...d, locked: !locked}))}><Icon path={locked ? LOCKED : UNLOCKED}/></button>
      <button title="Delete" disabled={items.some(drawings.isLocked)} onClick={() => drawings.remove(items)}><Icon path={TRASH}/></button>
    </div>;
  };
  return <aside className="drawing-tree" aria-label="Object tree">
    <header>Object tree<button title="Close object tree" onClick={() => drawings.toggleTree()}><Icon path="M8 8l12 12M8 20 20 8"/></button></header>
    <div className="tree-actions">
      {directions.map((d) => <button key={d} title={ORDER[d]} disabled={!list.length} onClick={() => drawings.reorder(list, d)}><Icon path={orderIcons[d]}/></button>)}
      <button title="Group drawings" disabled={list.length < 2} onClick={() => drawings.group(list, "Group " + (new Set(layers.map((d) => d.style.group?.id).filter(Boolean)).size + 1))}><Icon path={directory}/></button>
      <button title="Ungroup" disabled={!grouped} onClick={() => drawings.group(list)}><Icon path={ungroupIcon}/></button>
      <button title="Visibility" disabled={!list.length} onClick={() => open("Visibility")}><Icon path={visibility}/></button>
      <button title="Templates" disabled={!list.length} onClick={() => open("Templates")}><Icon path={templates}/></button>
    </div>
    <div className="tree-rows">
      {layers.flatMap((drawing) => {
        const id = drawing.style.group?.id;
        if (!id) return [row([drawing])];
        if (seen.has(id)) return [];
        seen.add(id);
        const items = drawings.members(drawing).reverse();
        return [row(items, true), ...(folded.includes(id) ? [] : items.map((d) => row([d])))];
      })}
    </div>
    <p>{layers.length ? "Drag to reorder · Double-click a name to edit" : "No drawings on this symbol"}</p>
  </aside>;
}
