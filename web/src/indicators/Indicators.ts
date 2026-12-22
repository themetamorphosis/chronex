import { useSyncExternalStore } from "react";
import { recall, remember } from "../memory";
import { standardOf, type Indicator } from "./kinds";

/** Which indicators are on the chart, with their settings. This browser remembers them. */
export class Indicators {
  list: readonly Indicator[] = recall().indicators ?? [];
  private listeners = new Set<() => void>();
  private next = Math.max(0, ...this.list.map((it) => it.id)) + 1;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getList = () => this.list;

  private set(list: readonly Indicator[]) {
    this.list = list;
    remember({ indicators: [...list] });
    for (const listener of this.listeners) listener();
  }

  add(kind: string) {
    this.set([...this.list, { id: this.next++, kind, hidden: false, ...standardOf(kind) }]);
  }

  change(id: number, part: Partial<Indicator>) {
    this.set(this.list.map((it) => (it.id === id ? { ...it, ...part } : it)));
  }

  remove(id: number) {
    this.set(this.list.filter((it) => it.id !== id));
  }

  clear() {
    this.set([]);
  }
}

export const useIndicators = (indicators: Indicators) => useSyncExternalStore(indicators.subscribe, indicators.getList);
