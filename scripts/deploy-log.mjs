// The deploy logbook: docs/DEPLOY-LOG.md, written from deployments/deploy-log.json.
// After a deploy has updated deployments/elysium-<net>.json:
//   node scripts/deploy-log.mjs --add testnet "CloakRouter takes several notes" "Many small notes trade at once"
// It finds what changed since the last entry by itself. Without arguments it writes the page again. A test
// (services/keeper/deployLog.test.mjs, in CI) fails while a record has a contract the logbook doesn't.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOG = join(REPO, "deployments/deploy-log.json");
const PAGE = join(REPO, "docs/DEPLOY-LOG.md");
export const NETS = ["testnet", "mainnet"];
export const readLog = () => JSON.parse(readFileSync(LOG, "utf8"));
export const readRecord = (net) => JSON.parse(readFileSync(join(REPO, `deployments/elysium-${net}.json`), "utf8"));
const OTC = { tokenList: "OTC token list", saleFactory: "OTC token sale factory", dealLink: "OTC deal links", wantedPost: "OTC wanted posts" };

/** Cloak's own contracts in a deploy record, by name. Wallets, Gloam's contracts and shared ones are left out. */
export function contractsOf(record) {
  const out = {};
  const isAddress = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
  for (const [k, v] of Object.entries(record)) if (/^(Cloak|Gloam(Funds|Receipt)Verifier)/.test(k) && isAddress(v)) out[k] = v;
  for (const [k, v] of Object.entries(record.CloakVaultMove ?? {})) if (isAddress(v)) out[`CloakVaultMove (${k})`] = v;
  for (const [k, name] of Object.entries(OTC)) if (isAddress(record.otc?.[k])) out[name] = record.otc[k];
  return out;
}

/** What the logbook says is in use on a network: name -> { address, date }. */
export function stateOf(entries, net) {
  const state = {};
  for (const e of entries.filter((x) => x.network === net)) {
    for (const [name, address] of Object.entries(e.contracts)) state[name] = { address, date: e.date };
    for (const name of e.gone ?? []) delete state[name];
  }
  return state;
}

/** The contracts in `now` that the logbook doesn't have at that address, and the ones no longer there. */
export function changesSince(entries, net, now) {
  const was = stateOf(entries, net);
  const contracts = Object.fromEntries(Object.entries(now).filter(([k, a]) => was[k]?.address.toLowerCase() !== a.toLowerCase()));
  return { contracts, gone: Object.keys(was).filter((k) => !(k in now)) };
}

export function page(entries) {
  const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const [t, m] = NETS.map((n) => stateOf(entries, n));
  const cell = (x) => (x ? `\`${x.address}\` (${day(x.date).replace(/, \d+$/, "")})` : "");
  const L = [
    "# Deploy logbook", "",
    "What each network runs now, and every deploy of Cloak's contracts since the post-quantum baseline, newest first (with",
    "the two contracts from before it that are still in use). Written by `scripts/deploy-log.mjs` from",
    "`deployments/deploy-log.json`: don't edit it by hand. The contracts retired at the baseline are in",
    "`docs/MAINNET-CONTRACTS.md`.", "",
    "**After a deploy:** the deploy script updates `deployments/elysium-<net>.json`, then",
    "`node scripts/deploy-log.mjs --add <net> \"what\" \"why\"` adds the entry. The testnet relay reads the record by itself.",
    "The mainnet relay's values go into `render.yaml` with `node scripts/keeper-env.mjs mainnet --write-render`.", "",
    "## In use now", "", "| Contract | Testnet (since) | Mainnet (since) |", "|---|---|---|",
    ...[...new Set([...Object.keys(m), ...Object.keys(t)])].sort().map((k) => `| ${k} | ${cell(t[k])} | ${cell(m[k])} |`), "", "## Deploys", "",
  ];
  const blocks = entries.map((e, i) => {
    const before = stateOf(entries.slice(0, i), e.network);
    const names = Object.keys(e.contracts);
    const replaced = names.some((k) => before[k]);
    return [
      `### ${day(e.date)}, ${e.network}: ${e.what}`, "", `${e.why} ${names.length === 1 ? "1 contract" : `${names.length} contracts`}.${e.notes ? ` ${e.notes}` : ""}`, "",
      replaced ? "| Contract | New | Replaced |" : "| Contract | Address |", replaced ? "|---|---|---|" : "|---|---|",
      ...names.map((k) => `| ${k} | \`${e.contracts[k]}\` |${replaced ? ` ${before[k] ? `\`${before[k].address}\`` : "new"} |` : ""}`),
      ...(e.gone?.length ? ["", `No longer used: ${e.gone.join(", ")}.`] : []), "",
    ];
  });
  return `${[...L, ...blocks.reverse().flat()].join("\n").trimEnd()}\n`;
}

export const writePage = (entries) => writeFileSync(PAGE, page(entries));
export const readPage = () => readFileSync(PAGE, "utf8");

/** Adds what changed in a network's record since its last entry. Returns the entry, or null when nothing did. */
export function addEntry(net, what, why, { date = new Date().toISOString().slice(0, 10), notes } = {}) {
  if (!NETS.includes(net) || !what || !why) throw new Error('usage: node scripts/deploy-log.mjs --add testnet|mainnet "what" "why" ["notes"]');
  const entries = readLog();
  const { contracts, gone } = changesSince(entries, net, contractsOf(readRecord(net)));
  if (!Object.keys(contracts).length && !gone.length) return null;
  const end = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
  const entry = { date, network: net, what: what.replace(/\.$/, ""), why: end(why), ...(notes ? { notes: end(notes) } : {}), contracts, ...(gone.length ? { gone } : {}) };
  entries.push(entry);
  writeFileSync(LOG, `${JSON.stringify(entries, null, 1)}\n`);
  writePage(entries);
  return entry;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--add") {
    const e = addEntry(process.argv[3], process.argv[4], process.argv[5], { notes: process.argv[6] });
    console.log(e ? `logged ${Object.keys(e.contracts).length} contracts on ${e.network}: ${Object.keys(e.contracts).join(", ")}` : "nothing new to log");
  } else {
    writePage(readLog());
    console.log("docs/DEPLOY-LOG.md written");
  }
}
