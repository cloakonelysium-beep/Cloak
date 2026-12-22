/**
 * Cloak OTC (docs/specs/OTC.md): token blocks sold in a sealed auction, deal links, wanted posts.
 *
 * A token sale is a sealed auction with the drop's bid surface, so bidding, opening bids, settling and delivering use
 * `CloakDrops` (pass the sale factory as its `otcFactory`), and private bids use `GloamPrivate.bidDropPrivately`. This
 * client adds what is OTC's own: listing a block (from a wallet, gasless, or privately through a one-time seller
 * account), deal links and wanted posts.
 */
import { x25519 } from "@noble/curves/ed25519";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { randomBytes } from "@noble/hashes/utils";
import { bytesToHex, concatHex, encodeAbiParameters, erc20Abi, getAddress, hexToBytes, keccak256, parseAbi, toBytes, toHex, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, generatePrivateKey, type PrivateKeyAccount } from "viem/accounts";
import { drandRoundAt, drandRoundTime } from "./seal.js";
import { MIN_REVEAL_SECS, REVEAL_MARGIN_SECS } from "./cloak.js";
import type { Wallet } from "./cloak.js";

const PARAMS = "(address creator,uint32 supply,uint32 maxPerBid,uint16 numTicks,uint16 wlBoostBps,uint16 royaltyBps,uint64 gtdEnd,uint64 commitEnd,uint64 revealEnd,uint64 tlockRound,uint128 floor,uint128 tickSize,uint128 gtdPrice,bytes32 gtdRoot,bytes32 wlRoot)";
const GASLESS = "(address seller,uint256 gasOwed,uint256 deadline,bytes sig,uint256 permitDeadline,uint8 v,bytes32 r,bytes32 s)";

export const otcSaleFactoryAbi = parseAbi([
  `function createSale(${PARAMS} p, address token, uint256 lotSize, string name, string symbol, string details) returns (address)`,
  `function createSaleFor(${PARAMS} p, address token, uint256 lotSize, string name, string symbol, string details, ${GASLESS} g) returns (address)`,
  `function saleDigest(${PARAMS} p, address token, uint256 lotSize, string name, string symbol, string details, address seller, uint256 gasOwed, uint256 nonce, uint256 deadline) view returns (bytes32)`,
  "function nonces(address) view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "function dropsCount() view returns (uint256)",
  "function drops(uint256) view returns (address)",
  "function tokens() view returns (address)",
  "function MAX_GAS_OWED() view returns (uint256)",
  "event DropCreated(uint256 indexed index, address indexed drop, address indexed creator, string name, string symbol)",
]);

export const otcSaleAbi = parseAbi([
  "function token() view returns (address)",
  "function lotSize() view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "function held() view returns (uint256)",
  "function gasOwed() view returns (uint256)",
  "function cancelled() view returns (bool)",
  "function undeliveredLots() view returns (uint32)",
  "function cancel()",
  "function recoverUndelivered(address to)",
]);

export const otcTokenListAbi = parseAbi([
  "function allowed(address) view returns (bool)",
  "function addableAt(address) view returns (uint256)",
  "event Added(address indexed token)",
  "event Removed(address indexed token)",
]);

export const dealLinkAbi = parseAbi([
  "function create(address token, uint256 amount, uint128 price, address buyer, address codeSigner, uint64 expiry) returns (uint256)",
  "function take(uint256 id, bytes sig) payable",
  "function giveBack(uint256 id)",
  "function takeDigest(uint256 id, address taker) view returns (bytes32)",
  "function getDeal(uint256 id) view returns ((address seller,address token,uint256 amount,uint128 price,uint16 feeBps,uint64 expiry,address buyer,address codeSigner,uint8 state))",
  "function dealsCount() view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "event DealCreated(uint256 indexed id, address indexed seller, address indexed token, uint256 amount, uint256 price, address buyer, address codeSigner, uint64 expiry)",
]);

export const wantedPostAbi = parseAbi([
  "function post(address token, uint256 wantAmount, uint64 expiry, bytes32 offerKey) payable returns (uint256)",
  "function offer(uint256 id, bytes sealedOffer)",
  "function accept(uint256 id, address seller, uint256 amount, uint128 price, uint64 fillBy)",
  "function fill(uint256 id, uint256 amount, uint128 price)",
  "function close(uint256 id)",
  "function getPost(uint256 id) view returns ((address buyer,address token,uint256 wantAmount,uint128 locked,uint16 feeBps,uint64 expiry,bytes32 offerKey,uint8 state,address seller,uint256 amount,uint128 price,uint64 fillBy))",
  "function postsCount() view returns (uint256)",
  "event Posted(uint256 indexed id, address indexed buyer, address indexed token, uint256 wantAmount, uint256 locked, uint64 expiry, bytes32 offerKey)",
  "event Offered(uint256 indexed id, bytes sealedOffer)",
]);

export interface OtcAddresses {
  saleFactory?: Address;
  dealLink?: Address;
  wantedPost?: Address;
  tokenList?: Address;
  /** First block to read OTC events from. */
  block?: bigint;
}

export const OTC_MAX_LOTS = 10_000;
export const OTC_DEAL_MAX_DAYS = 30;
export const DEAL_STATES = ["none", "open", "taken", "returned"] as const;
export const POST_STATES = ["none", "open", "accepted", "filled", "closed"] as const;

export interface CreateTokenSaleOptions {
  token: Address;
  /** How many lots, and the tokens in each (smallest units). */
  lots: number;
  lotSize: bigint;
  /** The public floor: HYPE (wei) per lot. */
  floor: bigint;
  tickSize?: bigint;
  numTicks?: number;
  /** Most lots one bid may ask for (default: all). */
  maxPerBid?: number;
  biddingSecs: number;
  revealSecs?: number;
  name: string;
  symbol: string;
  details?: Record<string, unknown>;
}

/** The sale's parameters, as the factory takes them, with drand-sealed bidding times. */
async function saleParams(pub: PublicClient, o: CreateTokenSaleOptions, creator: Address) {
  if (!Number.isInteger(o.lots) || o.lots < 1 || o.lots > OTC_MAX_LOTS) throw new Error(`A sale is 1 to ${OTC_MAX_LOTS} lots.`);
  if (o.lotSize <= 0n) throw new Error("Each lot needs some tokens.");
  if (o.floor <= 0n) throw new Error("Set a floor price above zero.");
  if (!o.name.trim() || o.name.length > 64 || !o.symbol.trim() || o.symbol.length > 16) throw new Error("Give the sale a name (up to 64 characters) and a symbol (up to 16).");
  const now = Number((await pub.getBlock()).timestamp);
  const gtdEnd = now + 90;
  const commitEnd = gtdEnd + o.biddingSecs;
  const tlockRound = drandRoundAt(commitEnd);
  const revealEnd = Math.max(commitEnd + Math.max(o.revealSecs ?? 600, MIN_REVEAL_SECS), drandRoundTime(tlockRound) + REVEAL_MARGIN_SECS);
  const zero = `0x${"0".repeat(64)}` as Hex;
  return {
    creator,
    supply: o.lots,
    maxPerBid: o.maxPerBid ?? o.lots,
    numTicks: o.numTicks ?? 200,
    wlBoostBps: 0,
    royaltyBps: 0,
    gtdEnd: BigInt(gtdEnd),
    commitEnd: BigInt(commitEnd),
    revealEnd: BigInt(revealEnd),
    tlockRound: BigInt(tlockRound),
    floor: o.floor,
    tickSize: o.tickSize ?? (o.floor / 20n || 1n),
    gtdPrice: 0n,
    gtdRoot: zero,
    wlRoot: zero,
  };
}

/** A gasless sale the seller signed, ready for the relay to send (`createSaleFor`). */
export interface SignedTokenSale {
  params: Awaited<ReturnType<typeof saleParams>>;
  token: Address;
  lotSize: bigint;
  name: string;
  symbol: string;
  details: string;
  gasless: { seller: Address; gasOwed: bigint; deadline: bigint; sig: Hex; permitDeadline: bigint; v: number; r: Hex; s: Hex };
}

export class CloakOtc {
  constructor(
    readonly publicClient: PublicClient,
    readonly walletClient: Wallet | undefined,
    readonly addresses: OtcAddresses,
  ) {}

  private wallet(w?: Wallet): Wallet {
    const x = w ?? this.walletClient;
    if (!x) throw new Error("CloakOtc: a wallet is required for this call");
    return x;
  }

  private need(a: Address | undefined, what: string): Address {
    if (!a) throw new Error(`${what} isn't available on this network yet.`);
    return a;
  }

  private async send(hash: Hex) {
    const r = await this.publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`transaction reverted: ${hash}`);
    return r;
  }

  /** Whether OTC may sell this token (Cloak launches and listed tokens until the audit). */
  async isListed(token: Address): Promise<boolean> {
    const list = this.need(this.addresses.tokenList, "OTC");
    return this.publicClient.readContract({ address: list, abi: otcTokenListAbi, functionName: "allowed", args: [token] });
  }

  /** The OTC side of a sale: which token, how many tokens a lot holds, the fee it was born with. */
  async saleInfo(sale: Address): Promise<{ token: Address; lotSize: bigint; feeBps: number; held: bigint; symbol: string; decimals: number; cancelled: boolean }> {
    const c = { address: sale, abi: otcSaleAbi } as const;
    const [token, lotSize, feeBps, held, cancelled] = await Promise.all([
      this.publicClient.readContract({ ...c, functionName: "token" }),
      this.publicClient.readContract({ ...c, functionName: "lotSize" }),
      this.publicClient.readContract({ ...c, functionName: "feeBps" }),
      this.publicClient.readContract({ ...c, functionName: "held" }),
      this.publicClient.readContract({ ...c, functionName: "cancelled" }),
    ]);
    const [symbol, decimals] = await Promise.all([
      this.publicClient.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }).catch(() => "?"),
      this.publicClient.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }).catch(() => 18),
    ]);
    return { token, lotSize, feeBps: Number(feeBps), held, symbol, decimals: Number(decimals), cancelled };
  }

  /** True when `sale` is a token sale (it has a lot size), not an NFT drop. */
  async isTokenSale(sale: Address): Promise<boolean> {
    return this.publicClient.readContract({ address: sale, abi: otcSaleAbi, functionName: "lotSize" }).then(() => true, () => false);
  }

  /** List a block from the connected wallet (approves the factory first if needed). */
  async createSale(o: CreateTokenSaleOptions, w?: Wallet): Promise<{ sale: Address; txHash: Hex; approvalTx?: Hex }> {
    const wallet = this.wallet(w);
    const factory = this.need(this.addresses.saleFactory, "OTC sales");
    if (!(await this.isListed(o.token))) throw new Error("This token can't be sold on OTC yet. Only Cloak launches and listed tokens can, until the audit.");
    const params = await saleParams(this.publicClient, o, wallet.account.address);
    const amount = BigInt(o.lots) * o.lotSize;
    const bal = await this.publicClient.readContract({ address: o.token, abi: erc20Abi, functionName: "balanceOf", args: [wallet.account.address] });
    if (bal < amount) throw new Error("You don't hold that many tokens.");
    let approvalTx: Hex | undefined;
    const allowance = await this.publicClient.readContract({ address: o.token, abi: erc20Abi, functionName: "allowance", args: [wallet.account.address, factory] });
    if (allowance < amount) {
      approvalTx = await wallet.writeContract({ address: o.token, abi: erc20Abi, functionName: "approve", args: [factory, amount], account: wallet.account, chain: wallet.chain });
      await this.send(approvalTx);
    }
    const details = JSON.stringify({ v: 1, kind: "tokens", ...(o.details ?? {}) });
    const { result, request } = await this.publicClient.simulateContract({ address: factory, abi: otcSaleFactoryAbi, functionName: "createSale", args: [params, o.token, o.lotSize, o.name, o.symbol, details], account: wallet.account });
    const txHash = await wallet.writeContract(request as never);
    await this.send(txHash);
    return { sale: result, txHash, approvalTx };
  }

  /**
   * Sign a gasless sale for the relay to send. The seller must have approved the factory for the tokens (or the token
   * takes an EIP-2612 permit, signed here when `permit` is true). `gasOwed` is repaid to the relay from the proceeds.
   */
  async signSale(o: CreateTokenSaleOptions & { gasOwed: bigint; permit?: boolean; deadlineSecs?: number }, w?: Wallet): Promise<SignedTokenSale> {
    const wallet = this.wallet(w);
    const factory = this.need(this.addresses.saleFactory, "OTC sales");
    const seller = wallet.account.address;
    const params = await saleParams(this.publicClient, o, seller);
    const details = JSON.stringify({ v: 1, kind: "tokens", ...(o.details ?? {}) });
    const now = Number((await this.publicClient.getBlock()).timestamp);
    const deadline = BigInt(now + (o.deadlineSecs ?? 600));
    const nonce = await this.publicClient.readContract({ address: factory, abi: otcSaleFactoryAbi, functionName: "nonces", args: [seller] });
    // EIP-712, so the wallet shows what is signed; the factory checks the same digest (saleDigest)
    const PARAMS_TUPLE = [{ type: "tuple", components: [{ name: "creator", type: "address" }, { name: "supply", type: "uint32" }, { name: "maxPerBid", type: "uint32" }, { name: "numTicks", type: "uint16" }, { name: "wlBoostBps", type: "uint16" }, { name: "royaltyBps", type: "uint16" }, { name: "gtdEnd", type: "uint64" }, { name: "commitEnd", type: "uint64" }, { name: "revealEnd", type: "uint64" }, { name: "tlockRound", type: "uint64" }, { name: "floor", type: "uint128" }, { name: "tickSize", type: "uint128" }, { name: "gtdPrice", type: "uint128" }, { name: "gtdRoot", type: "bytes32" }, { name: "wlRoot", type: "bytes32" }] }] as const;
    const paramsHash = keccak256(encodeAbiParameters(PARAMS_TUPLE, [params]));
    const namesHash = keccak256(encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "string" }], [o.name, o.symbol, details]));
    const chainId = this.publicClient.chain?.id ?? (await this.publicClient.getChainId());
    const sig = await wallet.signTypedData({
      account: wallet.account,
      domain: { name: "CloakOtcTokenSaleFactory", version: "1", chainId, verifyingContract: factory },
      types: { CreateSale: [{ name: "seller", type: "address" }, { name: "token", type: "address" }, { name: "lotSize", type: "uint256" }, { name: "params", type: "bytes32" }, { name: "names", type: "bytes32" }, { name: "gasOwed", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
      primaryType: "CreateSale",
      message: { seller, token: o.token, lotSize: o.lotSize, params: paramsHash, names: namesHash, gasOwed: o.gasOwed, nonce, deadline },
    });
    let permit = { permitDeadline: 0n, v: 0, r: `0x${"0".repeat(64)}` as Hex, s: `0x${"0".repeat(64)}` as Hex };
    if (o.permit) permit = await this.signPermit(o.token, factory, BigInt(o.lots) * o.lotSize, deadline, wallet);
    return { params, token: o.token, lotSize: o.lotSize, name: o.name, symbol: o.symbol, details, gasless: { seller, gasOwed: o.gasOwed, deadline, sig, ...permit } };
  }

  private async signPermit(token: Address, spender: Address, value: bigint, deadline: bigint, wallet: Wallet) {
    const abi = parseAbi(["function nonces(address) view returns (uint256)", "function name() view returns (string)", "function version() view returns (string)"]);
    const [nonce, name, version] = await Promise.all([
      this.publicClient.readContract({ address: token, abi, functionName: "nonces", args: [wallet.account.address] }),
      this.publicClient.readContract({ address: token, abi, functionName: "name" }),
      this.publicClient.readContract({ address: token, abi, functionName: "version" }).catch(() => "1"),
    ]);
    const sig = await wallet.signTypedData({
      account: wallet.account,
      domain: { name, version, chainId: this.publicClient.chain?.id ?? (await this.publicClient.getChainId()), verifyingContract: token },
      types: { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
      primaryType: "Permit",
      message: { owner: wallet.account.address, spender, value, nonce, deadline },
    });
    const b = hexToBytes(sig);
    return { permitDeadline: deadline, r: bytesToHex(b.slice(0, 32)), s: bytesToHex(b.slice(32, 64)), v: b[64] < 27 ? b[64] + 27 : b[64] };
  }

  /** Send a signed gasless sale (the relay's side; anyone can). */
  async sendSignedSale(signed: SignedTokenSale, w?: Wallet): Promise<{ sale: Address; txHash: Hex }> {
    const wallet = this.wallet(w);
    const factory = this.need(this.addresses.saleFactory, "OTC sales");
    const { result, request } = await this.publicClient.simulateContract({ address: factory, abi: otcSaleFactoryAbi, functionName: "createSaleFor", args: [signed.params, signed.token, signed.lotSize, signed.name, signed.symbol, signed.details, signed.gasless], account: wallet.account });
    const txHash = await wallet.writeContract(request as never);
    await this.send(txHash);
    return { sale: result, txHash };
  }

  /**
   * A one-time seller account for a private sale (docs/specs/OTC.md 4): a fresh key, derived from the private account's
   * seed and a counter, so it can always be found again and nothing links it to the seller's wallet. The private
   * balance pays the tokens out to it (a vault cash out to this address), it signs the gasless sale, and the proceeds
   * come back to it, to be shielded into the private balance again.
   */
  static sellerAccount(noteSeed: bigint, index: number): PrivateKeyAccount {
    const key = keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "uint256" }], ["cloak-otc-seller-v1", noteSeed, BigInt(index)]));
    return privateKeyToAccount(key);
  }

  // ───────────────────────────── deal links ─────────────────────────────

  /**
   * Escrow a block for one buyer. With `buyer`, only that wallet can take it. Without, it's a code link: a one-time key
   * is made here, and `code` (its private key) goes in the link. Keep the link private: whoever holds it can buy.
   */
  async createDeal(o: { token: Address; amount: bigint; price: bigint; buyer?: Address; expirySecs: number }, w?: Wallet): Promise<{ id: bigint; txHash: Hex; code?: Hex }> {
    const wallet = this.wallet(w);
    const deals = this.need(this.addresses.dealLink, "Deal links");
    if (o.expirySecs <= 0 || o.expirySecs > OTC_DEAL_MAX_DAYS * 86400) throw new Error(`A deal lasts up to ${OTC_DEAL_MAX_DAYS} days.`);
    if (!(await this.isListed(o.token))) throw new Error("This token can't be sold on OTC yet. Only Cloak launches and listed tokens can, until the audit.");
    const code = o.buyer ? undefined : generatePrivateKey();
    const codeSigner = code ? privateKeyToAccount(code).address : "0x0000000000000000000000000000000000000000";
    const allowance = await this.publicClient.readContract({ address: o.token, abi: erc20Abi, functionName: "allowance", args: [wallet.account.address, deals] });
    if (allowance < o.amount) await this.send(await wallet.writeContract({ address: o.token, abi: erc20Abi, functionName: "approve", args: [deals, o.amount], account: wallet.account, chain: wallet.chain }));
    const now = Number((await this.publicClient.getBlock()).timestamp);
    const { result, request } = await this.publicClient.simulateContract({ address: deals, abi: dealLinkAbi, functionName: "create", args: [o.token, o.amount, o.price, o.buyer ? getAddress(o.buyer) : "0x0000000000000000000000000000000000000000", codeSigner, BigInt(now + o.expirySecs)], account: wallet.account });
    const txHash = await wallet.writeContract(request as never);
    await this.send(txHash);
    return { id: result, txHash, code };
  }

  async getDeal(id: bigint) {
    const d = await this.publicClient.readContract({ address: this.need(this.addresses.dealLink, "Deal links"), abi: dealLinkAbi, functionName: "getDeal", args: [id] });
    return { ...d, state: DEAL_STATES[d.state] ?? "none" };
  }

  /** Take a deal: checks it first (open, not expired, the price), then pays. A code link needs its `code`. */
  async takeDeal(id: bigint, o: { code?: Hex; expectPrice?: bigint } = {}, w?: Wallet): Promise<Hex> {
    const wallet = this.wallet(w);
    const deals = this.need(this.addresses.dealLink, "Deal links");
    const d = await this.getDeal(id);
    const now = Number((await this.publicClient.getBlock()).timestamp);
    if (d.state !== "open") throw new Error(d.state === "taken" ? "Someone already took this deal." : "This deal was given back to the seller.");
    if (now >= Number(d.expiry)) throw new Error("This deal has expired.");
    if (o.expectPrice !== undefined && d.price !== o.expectPrice) throw new Error("The price isn't what you were told. Check with the seller before paying.");
    let sig: Hex = "0x";
    if (d.codeSigner !== "0x0000000000000000000000000000000000000000") {
      if (!o.code) throw new Error("This deal needs its link code.");
      const key = privateKeyToAccount(o.code);
      if (key.address.toLowerCase() !== d.codeSigner.toLowerCase()) throw new Error("That code isn't this deal's.");
      const digest = await this.publicClient.readContract({ address: deals, abi: dealLinkAbi, functionName: "takeDigest", args: [id, wallet.account.address] });
      // the contract adds the "\x19Ethereum Signed Message" prefix itself, so sign the inner hash as a message
      sig = await key.sign({ hash: digest });
    } else if (d.buyer.toLowerCase() !== wallet.account.address.toLowerCase()) {
      throw new Error("This deal is for another wallet.");
    }
    const { request } = await this.publicClient.simulateContract({ address: deals, abi: dealLinkAbi, functionName: "take", args: [id, sig], value: d.price, account: wallet.account });
    const h = await wallet.writeContract(request as never);
    await this.send(h);
    return h;
  }

  async giveBackDeal(id: bigint, w?: Wallet): Promise<Hex> {
    const wallet = this.wallet(w);
    const h = await wallet.writeContract({ address: this.need(this.addresses.dealLink, "Deal links"), abi: dealLinkAbi, functionName: "giveBack", args: [id], account: wallet.account, chain: wallet.chain });
    await this.send(h);
    return h;
  }

  // ───────────────────────────── wanted posts ─────────────────────────────

  /**
   * Ask for `wantAmount` of `token`, locking `lock` HYPE. Returns the post's offer key: keep `offerSecret` (only it
   * opens the offers), and share nothing else; the public key is on chain.
   */
  async postWanted(o: { token: Address; wantAmount: bigint; lock: bigint; expirySecs: number }, w?: Wallet): Promise<{ id: bigint; txHash: Hex; offerSecret: Hex }> {
    const wallet = this.wallet(w);
    const wanted = this.need(this.addresses.wantedPost, "Wanted posts");
    if (!(await this.isListed(o.token))) throw new Error("This token can't be bought on OTC yet. Only Cloak launches and listed tokens can, until the audit.");
    const secret = randomBytes(32);
    const pub = x25519.getPublicKey(secret);
    const now = Number((await this.publicClient.getBlock()).timestamp);
    const { result, request } = await this.publicClient.simulateContract({ address: wanted, abi: wantedPostAbi, functionName: "post", args: [o.token, o.wantAmount, BigInt(now + o.expirySecs), bytesToHex(pub)], value: o.lock, account: wallet.account });
    const txHash = await wallet.writeContract(request as never);
    await this.send(txHash);
    return { id: result, txHash, offerSecret: bytesToHex(secret) };
  }

  async getPost(id: bigint) {
    const p = await this.publicClient.readContract({ address: this.need(this.addresses.wantedPost, "Wanted posts"), abi: wantedPostAbi, functionName: "getPost", args: [id] });
    return { ...p, state: POST_STATES[p.state] ?? "none" };
  }

  /**
   * Seal an offer to a post's key: only the buyer can read it. With `sellerKey` (the seller's own public key, see
   * sellerOfferKey), a second sealed copy goes with it that only the seller can read, so any of the seller's devices
   * can tell later what it offered (audit round 3, H-01): 0x02 | buyer copy length (2 bytes) | buyer copy | seller copy.
   */
  static sealOffer(offerKey: Hex, offer: OtcOffer, sellerKey?: Hex): Hex {
    const buyer = CloakOtc.sealBox(offerKey, offer);
    if (!sellerKey) return buyer;
    const n = (buyer.length - 2) / 2;
    return concatHex(["0x02", toHex(n, { size: 2 }), buyer, CloakOtc.sealBox(sellerKey, offer)]);
  }

  private static sealBox(offerKey: Hex, offer: OtcOffer): Hex {
    const eph = randomBytes(32);
    const shared = x25519.getSharedSecret(eph, hexToBytes(offerKey));
    const key = hexToBytes(keccak256(concatHex([toHex(shared), toHex("cloak-otc-offer-v1")])));
    const nonce = randomBytes(24);
    const body = toBytes(JSON.stringify({ seller: offer.seller, amount: offer.amount.toString(), price: offer.price.toString(), note: offer.note?.slice(0, 280) }));
    const ct = xchacha20poly1305(key, nonce).encrypt(body);
    return concatHex([bytesToHex(x25519.getPublicKey(eph)), bytesToHex(nonce), bytesToHex(ct)]);
  }

  /**
   * Open a sealed offer with the post's secret (the buyer) or the seller's own secret (sellerOfferKey). Null for
   * anything that secret can't open. Reads both layouts: one box, or 0x02 | length | buyer copy | seller copy.
   */
  static openOffer(offerSecret: Hex, sealed: Hex): OtcOffer | null {
    const b = hexToBytes(sealed);
    const boxes: Uint8Array[] = [b];
    if (b.length > 3 && b[0] === 2) {
      const n = (b[1] << 8) | b[2];
      if (3 + n < b.length) boxes.push(b.slice(3, 3 + n), b.slice(3 + n));
    }
    for (const x of boxes) {
      const o = CloakOtc.openBox(offerSecret, x);
      if (o) return o;
    }
    return null;
  }

  private static openBox(offerSecret: Hex, b: Uint8Array): OtcOffer | null {
    try {
      const shared = x25519.getSharedSecret(hexToBytes(offerSecret), b.slice(0, 32));
      const key = hexToBytes(keccak256(concatHex([toHex(shared), toHex("cloak-otc-offer-v1")])));
      const j = JSON.parse(new TextDecoder().decode(xchacha20poly1305(key, b.slice(32, 56)).decrypt(b.slice(56))));
      return { seller: getAddress(j.seller), amount: BigInt(j.amount), price: BigInt(j.price), note: j.note };
    } catch {
      return null;
    }
  }

  private sellerSecrets = new Map<string, Hex>();

  /**
   * The seller's own offer key, from one signature of a fixed message by its wallet: the same on every device, so a
   * seller can read back its own offers anywhere (audit round 3, H-01). Asked once per session. Signing it moves
   * nothing and approves nothing.
   */
  async sellerOfferKey(w?: Wallet): Promise<{ secret: Hex; publicKey: Hex }> {
    const wallet = this.wallet(w);
    const k = wallet.account.address.toLowerCase();
    let secret = this.sellerSecrets.get(k);
    if (!secret) {
      const chainId = await this.publicClient.getChainId();
      const sig = await wallet.signMessage({ account: wallet.account, message: `Cloak OTC: read back my own sealed offers on chain ${chainId}.\n\nThis signature moves nothing and approves nothing.` } as never);
      secret = keccak256(concatHex([sig, toHex("cloak-otc-seller-v1")]));
      this.sellerSecrets.set(k, secret);
    }
    return { secret, publicKey: bytesToHex(x25519.getPublicKey(hexToBytes(secret))) };
  }

  /** The offers this wallet sent to post `id`, read back from the chain with its own key (any device). */
  async myOffers(id: bigint, w?: Wallet): Promise<OtcOffer[]> {
    const wallet = this.wallet(w);
    const { secret } = await this.sellerOfferKey(wallet);
    return (await this.offers(id, secret)).filter((o) => o.seller.toLowerCase() === wallet.account.address.toLowerCase());
  }

  /**
   * What an accepted post asks this wallet to deliver, and whether it is exactly one of the offers this wallet sent
   * (audit round 3, H-01: the buyer sets the accepted amount, and offers are sealed, so the contract can't check it).
   * Fill with `accepted` only when `matches`, or after the seller confirmed those exact terms.
   */
  async acceptedTerms(id: bigint, w?: Wallet): Promise<{ accepted: { amount: bigint; price: bigint }; matches: boolean; offers: OtcOffer[] }> {
    const p = await this.getPost(id);
    const offers = await this.myOffers(id, w);
    const accepted = { amount: p.amount, price: p.price };
    return { accepted, matches: offers.some((o) => o.amount === p.amount && o.price === p.price), offers };
  }

  /** Send a sealed offer to a post (anyone may; the relay can send it so the seller's wallet doesn't show). */
  async offer(id: bigint, offer: OtcOffer, w?: Wallet): Promise<Hex> {
    const wallet = this.wallet(w);
    const p = await this.getPost(id);
    if (p.state !== "open") throw new Error("This post isn't taking offers.");
    const { publicKey } = await this.sellerOfferKey(wallet);
    const sealed = CloakOtc.sealOffer(p.offerKey, offer, publicKey);
    const h = await wallet.writeContract({ address: this.need(this.addresses.wantedPost, "Wanted posts"), abi: wantedPostAbi, functionName: "offer", args: [id, sealed], account: wallet.account, chain: wallet.chain });
    await this.send(h);
    return h;
  }

  /** Every offer to a post that `offerSecret` opens. */
  async offers(id: bigint, offerSecret: Hex): Promise<(OtcOffer & { txHash: Hex })[]> {
    const wanted = this.need(this.addresses.wantedPost, "Wanted posts");
    const logs = await this.publicClient.getContractEvents({ address: wanted, abi: wantedPostAbi, eventName: "Offered", args: { id }, fromBlock: this.addresses.block ?? 0n, toBlock: "latest" });
    const out: (OtcOffer & { txHash: Hex })[] = [];
    for (const l of logs) {
      const o = CloakOtc.openOffer(offerSecret, l.args.sealedOffer as Hex);
      if (o) out.push({ ...o, txHash: l.transactionHash });
    }
    return out;
  }

  /**
   * The seller gets `fillWithinSecs` to fill, or until the post expires when that is sooner: the contract refuses a fill
   * window that runs past the post, and one shorter than 5 minutes.
   */
  async acceptOffer(id: bigint, o: OtcOffer, fillWithinSecs = 3600, w?: Wallet): Promise<Hex> {
    const wallet = this.wallet(w);
    const now = Number((await this.publicClient.getBlock()).timestamp);
    const fillBy = Math.min(now + fillWithinSecs, Number((await this.getPost(id)).expiry));
    if (fillBy < now + 360) throw new Error("This post closes too soon for a seller to fill it. Take your HYPE back and post again.");
    const h = await wallet.writeContract({ address: this.need(this.addresses.wantedPost, "Wanted posts"), abi: wantedPostAbi, functionName: "accept", args: [id, o.seller, o.amount, o.price, BigInt(fillBy)], account: wallet.account, chain: wallet.chain });
    await this.send(h);
    return h;
  }

  /**
   * The accepted seller fills: approves if needed, then tokens in and HYPE out in one transaction. `expected` is the
   * terms the seller agreed to (their offer, or the terms they were shown), never the post's terms read at fill time:
   * if the buyer accepts again with other terms in between, the contract refuses the fill (audit H-03) instead of
   * selling at the new price. Required, so a caller can't fall back to whatever the post says now.
   */
  async fill(id: bigint, expected: { amount: bigint; price: bigint }, w?: Wallet): Promise<Hex> {
    if (!expected || typeof expected.amount !== "bigint" || typeof expected.price !== "bigint") throw new Error("fill needs the amount and price you agreed to.");
    const wallet = this.wallet(w);
    const wanted = this.need(this.addresses.wantedPost, "Wanted posts");
    const p = await this.getPost(id);
    if (p.state !== "accepted" || p.seller.toLowerCase() !== wallet.account.address.toLowerCase()) throw new Error("This post isn't waiting for you to fill it.");
    const terms = expected;
    if (terms.amount !== p.amount || terms.price !== p.price) throw new Error("The buyer changed the terms of this post. Check the new amount and price before filling.");
    // approve only with time left to fill: an approval left hanging past fillBy is what a re-accept used to exploit
    const now = (await this.publicClient.getBlock()).timestamp;
    if (now + 60n > p.fillBy) throw new Error("Too little time is left to fill this post safely. Ask the buyer to accept again.");
    const allowance = await this.publicClient.readContract({ address: p.token, abi: erc20Abi, functionName: "allowance", args: [wallet.account.address, wanted] });
    if (allowance < terms.amount) await this.send(await wallet.writeContract({ address: p.token, abi: erc20Abi, functionName: "approve", args: [wanted, terms.amount], account: wallet.account, chain: wallet.chain }));
    const h = await wallet.writeContract({ address: wanted, abi: wantedPostAbi, functionName: "fill", args: [id, terms.amount, terms.price], account: wallet.account, chain: wallet.chain });
    await this.send(h);
    return h;
  }

  async closePost(id: bigint, w?: Wallet): Promise<Hex> {
    const wallet = this.wallet(w);
    const h = await wallet.writeContract({ address: this.need(this.addresses.wantedPost, "Wanted posts"), abi: wantedPostAbi, functionName: "close", args: [id], account: wallet.account, chain: wallet.chain });
    await this.send(h);
    return h;
  }

  /** Open wanted posts, newest first: the demand board (sizes and tokens, never prices). */
  async openPosts(max = 100) {
    const wanted = this.need(this.addresses.wantedPost, "Wanted posts");
    const n = Number(await this.publicClient.readContract({ address: wanted, abi: wantedPostAbi, functionName: "postsCount" }));
    const now = Number((await this.publicClient.getBlock()).timestamp);
    const out = [];
    for (let i = n - 1; i >= 0 && out.length < max; i--) {
      const p = await this.getPost(BigInt(i));
      if ((p.state === "open" || p.state === "accepted") && now < Number(p.expiry)) out.push({ id: BigInt(i), ...p });
    }
    return out;
  }
}

export interface OtcOffer {
  seller: Address;
  amount: bigint;
  price: bigint;
  note?: string;
}
