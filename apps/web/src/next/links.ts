import { useEffect, useState } from "react";
import { loadLinks, type LinkRecord } from "../links";
import { every } from "../every";
import { useApp } from "../state";

/** The links this account made, as this browser keeps them. Read again when the page changes and every 15 seconds. */
export function useMyLinks(path = ""): { list: LinkRecord[]; reload: () => void } {
  const { priv } = useApp();
  const [list, setList] = useState<LinkRecord[]>([]);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!priv) return setList([]);
    let live = true;
    const go = () => void loadLinks(priv.keys).then((x) => live && setList(x));
    go();
    const stop = every(go, 15_000);
    return () => {
      live = false;
      stop();
    };
  }, [priv, path, n]);
  return { list, reload: () => setN((x) => x + 1) };
}

/** Claim links with money still in them. */
export const isWaiting = (l: LinkRecord) => l.kind === "claim" && !["claimed", "back", "unfunded"].includes(l.status ?? "open");
export const useUnclaimed = (path: string) => useMyLinks(path).list.filter(isWaiting).length;
