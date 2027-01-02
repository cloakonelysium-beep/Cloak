import { useEffect, useState } from "react";
import { parseClaimLink } from "@cloakely/sdk";
import { GLOAM } from "../config";
import { linkProblem } from "../errors";
import { useMyAddress } from "../payee";
import { QR } from "../qr";
import { Link, navigate } from "../router";
import { useCardLimit } from "../spicenet";
import { useApp } from "../state";
import { Icon } from "../ui";
import { Page, Seen, SignIn } from "./parts";

const S = (d: string) => <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const INFO = S("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.500M12 7.500h.01");

/** Every way to put money in, each on its own page. The "i" says more without leaving. */
export function Deposit() {
  const card = useCardLimit();
  const [info, setInfo] = useState("");
  const [link, setLink] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { document.title = "Cloak · Deposit"; }, []);
  const ways: [string, string, JSX.Element, string, string?][] = [
    ["/app/portfolio/shield", "My wallet", <Icon.shield size={22} />, "Move money in from the wallet you signed in with. People see it go in. After that it's private."],
    ...(GLOAM?.receive ? ([
      ["/app/deposit/receive", "External wallet", <Icon.wallet size={22} />, "Get an address. Send HYPE or USDC to it from any wallet or exchange on Elysium. No fee."],
      ["/app/deposit/bridge", "Another chain", <Icon.bridge size={22} />, "Bring HYPE or USDC over from 20 chains. Powered by Relay, which takes its own fee."],
    ] as [string, string, JSX.Element, string][]) : []),
    ["/app/deposit/private", "Private balance", <Icon.lock size={22} />, "Share your private address. Anyone on Cloak can pay you and nobody else sees it."],
    ...(GLOAM?.receive ? ([["/app/deposit/card", "Card", S("M4 5.500h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM3 10h18M7 15h4"), "Buy USDC with a debit or credit card. It lands in your private balance. Powered by Spicenet.", card.on ? card.range : "Soon"]] as [string, string, JSX.Element, string, string][]) : []),
    ["/app/deposit/request", "Request payment", <Icon.link size={22} />, "Make a link that asks for money. Send it to anyone."],
  ];
  const open = () => {
    setErr("");
    try {
      const u = new URL(link.trim(), location.origin);
      if (/^\/pay\/?$/.test(u.pathname) && u.search) return navigate(`/pay${u.search}${u.hash}`);
      parseClaimLink(u.hash);
      navigate(`/claim${u.hash}`);
    } catch (e) {
      setErr(link.trim() ? linkProblem(e) : "Paste a payment link first.");
    }
  };
  return (
    <Page title="Where is it coming from?">
      <div className="nx-card nx-ways">
        {ways.map(([to, label, icon, text, tag]) => (
          <div key={to}>
            <div className="nx-way">
              <Link to={to}><span className="nx-dot">{icon}</span>{label}{tag && <i>{tag}</i>}</Link>
              <button aria-label={`What is ${label}`} aria-expanded={info === to} onClick={() => setInfo(info === to ? "" : to)}>{INFO}</button>
            </div>
            {info === to && <p>{text}</p>}
          </div>
        ))}
      </div>
      <form className="nx-paste" onSubmit={(e) => { e.preventDefault(); open(); }}>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a payment link" aria-label="Payment link" />
        <button className="btn btn-ink">Claim</button>
      </form>
      {err && <div className="err" role="alert">{err}</div>}
    </Page>
  );
}

/** The private address to share: a code to scan and one button. */
export function PrivateAddress() {
  const { priv, privAddress, toast } = useApp();
  const mine = useMyAddress(privAddress ?? "");
  useEffect(() => { document.title = "Cloak · Your private address"; }, []);
  const copy = async () => {
    const a = await mine.get();
    const ok = await (navigator.clipboard?.writeText(a.text) ?? Promise.reject()).then(() => true, () => false);
    toast(ok ? "Address copied" : "Your address is ready. Press copy again.");
  };
  const text = mine.text ?? privAddress ?? "";
  return (
    <Page title="Private balance" back="/app/deposit">
      {!priv ? <SignIn to="see your address" /> : (
        <div className="nx-form nx-mid">
          {/* the full address makes a code too fine for most cameras: it shows once the short one exists */}
          {text.length < 120 ? <QR text={text} size={220} label="Your private address" /> : <span className="nx-dot"><Icon.lock size={22} /></span>}
          <p className="nx-addr" title={text}>{text.length > 90 ? `${text.slice(0, 26)}…${text.slice(-12)}` : text}</p>
          <button className="btn btn-ink btn-lg btn-block" disabled={mine.busy} onClick={copy}>{mine.busy ? "Setting up your address…" : "Copy"}</button>
          <Seen>Nobody sees who paid you, or how much</Seen>
        </div>
      )}
    </Page>
  );
}
