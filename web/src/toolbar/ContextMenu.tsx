import { Fragment, useLayoutEffect, useRef } from "react";
import { Icon } from "../Icon";
import { useDismiss } from "./useDismiss";

export interface Item {
  title: string;
  icon?: string;
  keys?: string;
  choose: () => void;
}

interface Props {
  /** Where the mouse is, inside the chart. */
  x: number;
  y: number;
  /** With a line between them. Empty ones are left out. */
  groups: Item[][];
  onClose: () => void;
}

/** What a right click on the chart opens. It opens upwards or to the left where there is no room. */
export function ContextMenu({ x, y, groups, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, true, onClose);
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight, offsetParent, style } = box.current!;
    const room = { x: offsetParent!.clientWidth - offsetWidth, y: offsetParent!.clientHeight - offsetHeight };
    style.left = `${Math.max(x > room.x ? x - offsetWidth : x, 0)}px`;
    style.top = `${Math.max(y > room.y ? Math.min(y - offsetHeight, room.y) : y, 0)}px`;
  });
  return (
    <div ref={box} className="menu candle-menu" role="menu" onContextMenu={(e) => e.preventDefault()}>
      {groups
        .filter((items) => items.length)
        .map((items, i) => (
          <Fragment key={items[0].title}>
            {i > 0 && <hr />}
            {items.map(({ title, icon, keys, choose }) => (
              <button
                key={title}
                role="menuitem"
                onClick={() => {
                  onClose();
                  choose();
                }}
              >
                <span className="menu-icon">{icon && <Icon path={icon} />}</span>
                {title}
                {keys && <kbd>{keys}</kbd>}
              </button>
            ))}
          </Fragment>
        ))}
    </div>
  );
}
