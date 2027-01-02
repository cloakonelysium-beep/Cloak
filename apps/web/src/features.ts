import { IS_MAINNET } from "./config";

/**
 * What mainnet shows. Each of these is announced on its own (Bob, Dec 23): turn its line to `true` when he says so,
 * and it appears in the menu, the sign-in window, the docs and the pitch together. Testnet always shows everything.
 *
 * Hidden, not blocked: a page still opens at its own address, so anyone with something in it can always reach it.
 * docs/MAINNET-LAUNCH.md, "Announcing features one by one".
 */
const ON_MAINNET = {
  /** Hidden again since Dec 30 (Bob), no date set. The contracts and the page stay. */
  otc: false,
  governance: true,
  passkey: true,
  google: true,
  /** Gloam @names: paying one, and the Names page. */
  names: false,
  /** Short addresses (gloamr3.…). The mainnet keeper also needs SHORT_ADDRESSES=1 and a little ETH on Base; without
   *  them everyone simply gets their full address. */
  shortAddresses: true,
  /** Picking a Ramses pool when making a launch. Shown as coming soon until it opens (Bob, Dec 23). */
  ramsesLaunches: false,
  /** The new app design (src/next): a top bar with Simple and Pro, the glass balance card, Transactions. Off, the site
   *  is the sidebar design, unchanged. Turning it on also makes dark the first-visit theme: public/theme.js. */
  newApp: false,
};

export type Feature = keyof typeof ON_MAINNET;
export const shows = (f: Feature): boolean => !IS_MAINNET || ON_MAINNET[f];

/** What to offer somebody whose passkey can't be used, with only the sign-ins this network shows. */
export const INSTEAD_OF_PASSKEY: string = shows("google") ? "Google or a wallet" : "a wallet";

/** "a passkey, Google or your wallet", with only the sign-ins this network shows. */
export const SIGN_INS: string = (() => {
  const xs = [...(shows("passkey") ? ["a passkey"] : []), ...(shows("google") ? ["Google"] : []), "your wallet"];
  return xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`;
})();
