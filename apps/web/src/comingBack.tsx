import { useEffect, useState } from "react";
import { every } from "./every";
import { useApp } from "./state";

/**
 * A trade that spends several notes sends them one by one, so one that stops half way leaves money out of the balance
 * for a while. It comes back by itself (finishPending); this says so, instead of a balance that just looks smaller.
 */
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
  const waiting = trades.filter((t) => !t.back);
  const by = new Date(Math.max(...waiting.map((t) => t.until), 0) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <div className="warnbox" role="status" style={{ margin: "12px 0" }}>
      {waiting.length < trades.length
        ? "A trade didn't go through. Its money is on its way back to your balance. Keep this page open for a few minutes."
        : `A trade is still open. If it was interrupted, its money starts coming back after ${by}. Keep using the same browser and don't clear its data before then.`}
    </div>
  );
}
