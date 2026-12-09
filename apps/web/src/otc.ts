import { CloakDrops, CloakOtc, type Wallet } from "@cloakely/sdk";
import type { Hex } from "viem";
import { OTC } from "./config";
import { publicClient } from "./wallet";

/** The OTC client: reads with no wallet, writes with one. */
export function otcClient(wallet?: Wallet | null): CloakOtc {
  if (!OTC) throw new Error("Cloak OTC isn't available on this network yet.");
  return new CloakOtc(publicClient, wallet ?? undefined, OTC);
}

/** Token sales are sealed auctions with the drop's surface: bid, read and claim them with the drops client. */
export function otcSales(wallet?: Wallet | null): CloakDrops {
  if (!OTC) throw new Error("Cloak OTC isn't available on this network yet.");
  return new CloakDrops(publicClient, wallet ?? undefined, OTC.saleFactory, OTC.block, undefined, undefined, undefined, OTC.saleFactory);
}

/** A wanted post's offer secret, kept only in this browser: without it nobody, the buyer included, reads the offers. */
const KEY = "cloak.otc.wanted";
export function saveOfferSecret(id: bigint, secret: Hex) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    all[id.toString()] = secret;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* blocked storage: the secret is also shown once to copy */
  }
}
export function offerSecretOf(id: bigint): Hex | null {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}")[id.toString()] as Hex) ?? null;
  } catch {
    return null;
  }
}
export function myPostIds(): bigint[] {
  try {
    return Object.keys(JSON.parse(localStorage.getItem(KEY) ?? "{}")).map((k) => BigInt(k));
  } catch {
    return [];
  }
}
