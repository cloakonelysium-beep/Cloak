import { useEffect, useState } from "react";
import { every } from "./every";
import { useApp } from "./state";

/** A trade of several notes that stopped half way: its money comes back by itself (finishPending). One calm line says so. */
export function ComingBack({ busy = false }: { busy?: boolean }) {
  const { priv } = useApp();
  const [trades, set] = useState<ReturnType<NonNullable<typeof priv>["stoppedTrades"]>>([]);
  useEffect(() => {
    set([]);
    if (!priv) return;
    const go = () => set(priv.stoppedTrades());
    go();
    return every(go, 5_000);
  }, [priv]);
  if (busy || !trades.length) return null;
  return (
    <p className="small mute" role="status" style={{ display: "flex", alignItems: "center", gap: 10, margin: "12px 0" }}>
      <span className="dot live" style={{ marginLeft: 3 }} />
      {trades.some((t) => t.back) ? "Refunding your last trade." : "Finishing your last trade."} Keep this page open.
    </p>
  );
}
