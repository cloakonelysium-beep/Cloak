import { useEffect, useState } from "react";
import { ensureShortAddress, resolvePayee, shortAddressOf, type Payee } from "@cloakely/sdk";
import { KEEPER_URL } from "./config";
import { shows } from "./features";

/**
 * Gloam names (@duke) and short addresses (gloamr3.…) on Send (docs/specs/NAMES.md). Looked up as the payer types,
 * shown before anything is proved, and looked up again on send. The address a name paid last time is kept in this
 * browser only, so a name that now points somewhere else gets a warning first.
 */
export const isLookup = (to: string) => (shows("names") && to.trim().startsWith("@")) || (shows("shortAddresses") && to.trim().startsWith("gloamr3."));

const lastKey = (name: string) => `cloak.names.last.${name}`;
const lastTag = (name: string): string | null => {
  try {
    return localStorage.getItem(lastKey(name));
  } catch {
    return null;
  }
};
/** After a payment to a name went out: what it paid, for next time's check. */
export function rememberPaid(p: Payee) {
  if (p.kind !== "name") return;
  try {
    localStorage.setItem(lastKey(p.name), p.tag);
  } catch {}
}
/** The name now points at a different address than the last payment from this browser went to. */
export const nameMoved = (p: Payee) => p.kind === "name" && !!lastTag(p.name) && lastTag(p.name) !== p.tag;

const shortTag = (t: string) => `${t.slice(0, 14)}…${t.slice(-6)}`;
const day = (d: Date) => d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

type State = { busy: true } | { payee: Payee } | { err: string } | null;

/** What `to` resolves to, looked up 400 ms after the last keystroke. */
export function usePayee(to: string): State {
  const [st, setSt] = useState<State>(null);
  useEffect(() => {
    if (!isLookup(to)) return setSt(null);
    let live = true;
    setSt({ busy: true });
    const t = setTimeout(() => {
      resolvePayee(to).then(
        (payee) => live && setSt({ payee }),
        (e) => live && setSt({ err: (e as Error).message }),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [to]);
  return st;
}

/** One line under the recipient field: where the money goes, and any warning. */
export function PayeePreview({ st }: { st: State }) {
  if (!st) return null;
  if ("busy" in st) return <p className="xs mute" style={{ margin: "6px 0 0" }}>Looking it up…</p>;
  if ("err" in st) return <p className="xs" style={{ margin: "6px 0 0", color: "var(--danger, #c0392b)" }}>{st.err}</p>;
  const p = st.payee;
  return (
    <div style={{ margin: "6px 0 0" }}>
      <p className="xs mute" style={{ margin: 0 }}>
        {p.kind === "name" ? <>@{p.name} pays </> : <>This short address pays </>}
        <span className="mono" title={p.tag}>{shortTag(p.tag)}</span>, a post-quantum address
        {p.kind === "name" && <>, held until {day(p.expires)}</>}.
      </p>
      {p.kind === "name" && p.grace && <p className="xs" style={{ margin: "4px 0 0", color: "var(--warn, #b7791f)" }}>This name has expired and is in its last 30 days. It still pays {p.name}, but check with them first.</p>}
      {p.kind === "name" && nameMoved(p) && <p className="xs" style={{ margin: "4px 0 0", color: "var(--warn, #b7791f)" }}>@{p.name} now points at a different address than your last payment to it. Check with them before you send.</p>}
    </div>
  );
}

/**
 * This account's own address, to share: the short one (gloamr3.…). Its keys are written on Base the first time the
 * person asks for it, not when they open the account or deposit, so the write doesn't line up with a deposit from their
 * wallet. If that can't happen now, the full address stands in. Both pay the same account.
 */
export function useMyAddress(privAddress: string) {
  const tag = privAddress.replace(/^cloak:/, "");
  const [st, setSt] = useState<{ text: string | null; full?: boolean; busy?: boolean }>({ text: null });
  useEffect(() => {
    setSt({ text: null });
    if (!shows("shortAddresses") || !tag.startsWith("gloamr2.")) return;
    let live = true;
    // already written (another device, or Gloam's app): ready at once
    shortAddressOf(tag).then((r) => live && r?.written && setSt({ text: r.short }), () => {});
    return () => {
      live = false;
    };
  }, [tag]);
  const get = async (): Promise<{ text: string; full: boolean }> => {
    if (!shows("shortAddresses")) return { text: privAddress, full: false };
    if (st.text && !st.full) return { text: st.text, full: false };
    setSt((x) => ({ ...x, busy: true }));
    const short = await ensureShortAddress(tag, { relayUrl: KEEPER_URL }).catch(() => null);
    const r = { text: short ?? privAddress, full: !short };
    setSt(r);
    return r;
  };
  return { ...st, get };
}
