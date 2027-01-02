import { useSyncExternalStore } from "react";

/** Simple or Pro, and whether amounts are hidden. Kept in this browser. */
const read = (k: string) => {
  try {
    return localStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
};
const state = { mode: read("cloak.mode") === "pro" ? "pro" : "simple", hide: read("cloak.hide") === "1" };
const subs = new Set<() => void>();
const on = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const save = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {}
  subs.forEach((f) => f());
};
export const usePro = () => useSyncExternalStore(on, () => state.mode === "pro");
export const setPro = (pro: boolean) => ((state.mode = pro ? "pro" : "simple"), save("cloak.mode", state.mode));
export const useHide = () => useSyncExternalStore(on, () => state.hide);
export const setHide = (h: boolean) => ((state.hide = h), save("cloak.hide", h ? "1" : ""));
