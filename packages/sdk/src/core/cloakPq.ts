/**
 * Cloak's post-quantum holder proofs: the holder-funds proof (one note holds at least an amount) and the payment
 * receipt, on Cloak's copy of Gloam's hash-based prover (pq-prover-cloak: Gloam's prover with these two circuits added,
 * circuit ids 4 and 5). On chain they're checked by PQFundsVerifier (CloakFundsGate) and PQReceiptVerifier
 * (CloakReceiptCheck), Gloam's PQVerifier with Cloak's circuit parameters.
 *
 * The files come from Cloak's site (/circuits/cloak) or jsDelivr, and every file is checked against the SHA-256 below
 * before it's used. Each proof's 32-byte seed is fresh randomness drawn here (crypto.getRandomValues), never reused in
 * this process, and the witness (it holds the note's secret) is wiped from the module's memory after proving, as in
 * Gloam's own wasm backend (pqWasm.ts), which this follows.
 */
import { toHex, type Hex } from "viem";
import * as gloam from "@gloamtrade/sdk";
import { fetchCircuit } from "../private/prover.js";

export type CloakPqCircuit = "funds" | "receipt";

/** Circuit ids in Cloak's prover module (Gloam's three are 1 to 3) and each circuit's public input count. */
export const CLOAK_PQ_CIRCUIT_IDS: Readonly<Record<CloakPqCircuit, number>> = Object.freeze({ funds: 4, receipt: 5 });
const NUM_PUBLIC: Readonly<Record<CloakPqCircuit, number>> = Object.freeze({ funds: 5, receipt: 7 });

/** SHA-256 of each file: the prover module, each circuit's .pqc blob and its circom witness generator. */
export const CLOAK_PQ_FILES = {
  prover: { file: "cloak_pq_prover.wasm", sha256: "25799a92c8b23edce1e3a9040b3462eb2b22526256069783d2af6e334d431be8" },
  funds: {
    blob: { file: "funds.pqc", sha256: "40430a2f5a8af41f2076d516efaccfbe9a7880e8e6d153f35483d7c061e4a117" },
    wasm: { file: "funds.wasm", sha256: "8ab0831d6ef5007b8785db41ccc981823b77a9a73cf90df92feb123c48f768e7" },
  },
  receipt: {
    blob: { file: "receipt.pqc", sha256: "5d17ee9a49bb653cfdbfd16f55cc097bfb2a98ba51d529b2112ed2845512a5b8" },
    // the same witness generator as Gloam's receipt circuit (the circuit is Gloam's, unchanged)
    wasm: { file: "receipt.wasm", sha256: "14733e0d4f598d6b392ce8e955eae5624ace80932aa9acdb9298d26c6d1a8fc1" },
  },
} as const;

/** Where the files are tried, in order: the site's own copy, then jsDelivr from Cloak's public repo. */
export const CLOAK_PQ_SOURCES = ["/circuits/cloak"];

/** A post-quantum holder proof: the proof bytes and its public inputs, in the circuit's order. */
export interface CloakPqProof {
  proof: Hex;
  publicInputs: bigint[];
}

/** Proves one circuit from its circom input (Gloam's witness builders make these). */
export type CloakPqProver = (input: Record<string, unknown>) => Promise<CloakPqProof>;

const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

type Exports = {
  memory: { buffer: ArrayBuffer };
  pq_alloc(len: number): number;
  pq_free(ptr: number, len: number): void;
  pq_out_ptr(): number;
  pq_out_len(): number;
  pq_load_circuit(id: number, ptr: number, len: number): number;
  pq_prove(id: number, witnessPtr: number, witnessLen: number, seedPtr: number): number;
  pq_verify(id: number, proofPtr: number, proofLen: number, pubPtr: number, pubLen: number): number;
};

const ERRORS: Record<number, string> = {
  [-1]: "Unknown circuit.",
  [-2]: "This circuit file is not the pinned one.",
  [-3]: "This circuit file could not be read.",
  [-4]: "Load the circuit first.",
  [-5]: "The witness could not be read.",
  [-6]: "The witness does not satisfy the circuit.",
  [-7]: "The public inputs could not be read.",
};
const check = (code: number) => {
  if (code < 0) throw new Error(ERRORS[code] ?? `Prover error ${code}.`);
  return code;
};

function words(values: readonly bigint[]): Uint8Array {
  const b = new Uint8Array(32 * values.length);
  values.forEach((v, i) => {
    let x = v;
    if (x < 0n || x >= FIELD) throw new Error("A field element is out of range.");
    for (let j = 31; j >= 0; j--) {
      b[32 * i + j] = Number(x & 0xffn);
      x >>= 8n;
    }
  });
  return b;
}

const usedSeeds = new Set<string>();
function freshSeed(): Uint8Array {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (!c?.getRandomValues) throw new Error("No secure random source here, so no proof is made.");
  const seed = new Uint8Array(32);
  c.getRandomValues(seed);
  const key = toHex(seed);
  if (seed.every((x) => x === 0) || usedSeeds.has(key)) throw new Error("The random source repeated itself, so no proof is made.");
  usedSeeds.add(key);
  return seed;
}

/** Cloak's prover module (cloak_pq_prover.wasm) for the funds and receipt circuits: prove and verify. */
export interface CloakPqBackend {
  loadCircuit(circuit: CloakPqCircuit, blob: Uint8Array): void;
  prove(circuit: CloakPqCircuit, blob: Uint8Array, witnessGen: Uint8Array, input: Record<string, unknown>): Promise<CloakPqProof>;
  verify(circuit: CloakPqCircuit, proof: Hex | Uint8Array, publicInputs: readonly bigint[]): boolean;
}

export async function cloakPqBackend(proverWasm: Uint8Array): Promise<CloakPqBackend> {
  const api = (globalThis as { WebAssembly?: { instantiate(b: Uint8Array, i: object): Promise<{ instance: { exports: unknown } }> } }).WebAssembly;
  if (!api) throw new Error("WebAssembly is not available here, so no post-quantum proof can be made.");
  const ex = (await api.instantiate(proverWasm, {})).instance.exports as Exports;
  const loaded = new Map<CloakPqCircuit, string>();
  const copyIn = (bytes: Uint8Array): [number, number] => {
    const ptr = ex.pq_alloc(bytes.length);
    new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
  };
  const free = ([ptr, len]: [number, number], wipe = false) => {
    if (wipe) new Uint8Array(ex.memory.buffer, ptr, len).fill(0);
    ex.pq_free(ptr, len);
  };
  const loadCircuit = (circuit: CloakPqCircuit, blob: Uint8Array) => {
    const tag = toHex(blob.subarray(0, 64)) + blob.length;
    if (loaded.get(circuit) === tag) return;
    const a = copyIn(blob);
    try {
      check(ex.pq_load_circuit(CLOAK_PQ_CIRCUIT_IDS[circuit], a[0], a[1]));
    } finally {
      free(a);
    }
    loaded.set(circuit, tag);
  };
  return {
    loadCircuit,
    async prove(circuit, blob, witnessGen, input) {
      loadCircuit(circuit, blob);
      const witness = await gloam.pqCircomWitness(witnessGen, input);
      const wit = words(witness);
      const seed = freshSeed();
      const w = copyIn(wit);
      const s = copyIn(seed);
      wit.fill(0);
      seed.fill(0);
      try {
        check(ex.pq_prove(CLOAK_PQ_CIRCUIT_IDS[circuit], w[0], w[1], s[0]));
      } finally {
        free(w, true);
        free(s, true);
      }
      const proof = toHex(new Uint8Array(ex.memory.buffer, ex.pq_out_ptr(), ex.pq_out_len()).slice());
      return { proof, publicInputs: witness.slice(1, 1 + NUM_PUBLIC[circuit]) };
    },
    verify(circuit, proof, publicInputs) {
      if (!loaded.has(circuit)) throw new Error(ERRORS[-4]);
      let pubs: Uint8Array;
      let bytes: Uint8Array;
      try {
        pubs = words(publicInputs);
        bytes = typeof proof === "string" ? Uint8Array.from(Buffer_from_hex(proof)) : proof;
      } catch {
        return false;
      }
      const p = copyIn(bytes);
      const q = copyIn(pubs);
      try {
        return check(ex.pq_verify(CLOAK_PQ_CIRCUIT_IDS[circuit], p[0], p[1], q[0], q[1])) === 1;
      } finally {
        free(p);
        free(q);
      }
    },
  };
}

function Buffer_from_hex(h: Hex): number[] {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(h)) throw new Error("A proof must be bytes.");
  const out: number[] = [];
  for (let i = 2; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
  return out;
}

let backend: Promise<CloakPqBackend> | null = null;
const files = new Map<string, Promise<[Uint8Array, Uint8Array]>>();

/** The prover module from `sources`, checked against its pin. One per page; kept for later proofs. */
export function cloakPqBackendFrom(sources: string[] = CLOAK_PQ_SOURCES): Promise<CloakPqBackend> {
  if (!backend) {
    const pin = CLOAK_PQ_FILES.prover;
    backend = fetchCircuit(sources, [pin.file, pin.file], { wasm: pin.sha256, zkey: pin.sha256 }, "Cloak's post-quantum prover")
      .then(([wasm]) => cloakPqBackend(wasm))
      .catch((e) => ((backend = null), Promise.reject(e)));
  }
  return backend;
}

/** A circuit's witness generator and .pqc blob from `sources`, checked against their pins. */
export function cloakPqFiles(circuit: CloakPqCircuit, sources: string[] = CLOAK_PQ_SOURCES): Promise<[Uint8Array, Uint8Array]> {
  const k = `${circuit}|${sources.join(",")}`;
  if (!files.has(k)) {
    const f = CLOAK_PQ_FILES[circuit];
    const p = fetchCircuit(sources, [f.wasm.file, f.blob.file], { wasm: f.wasm.sha256, zkey: f.blob.sha256 }, `Cloak's post-quantum ${circuit} circuit`);
    files.set(k, p.catch((e) => (files.delete(k), Promise.reject(e))));
  }
  return files.get(k)!;
}

/**
 * A post-quantum holder prover (funds or receipt) for joinFundsGate, proveReceipt and GloamPrivate.proveFunds.
 * Downloads about 3 MB the first time it proves; a proof takes about a second and is about 152 KB.
 */
export function cloakHolderProver(circuit: CloakPqCircuit, sources: string[] = CLOAK_PQ_SOURCES): CloakPqProver {
  return async (input) => {
    const [b, [wasm, blob]] = await Promise.all([cloakPqBackendFrom(sources), cloakPqFiles(circuit, sources)]);
    return b.prove(circuit, blob, wasm, input);
  };
}

/** Check a holder proof off chain (a reader's own check, as the on-chain verifier does). */
export async function verifyCloakPqProof(circuit: CloakPqCircuit, proof: Hex | Uint8Array, publicInputs: readonly bigint[], sources: string[] = CLOAK_PQ_SOURCES): Promise<boolean> {
  const [b, [, blob]] = await Promise.all([cloakPqBackendFrom(sources), cloakPqFiles(circuit, sources)]);
  b.loadCircuit(circuit, blob);
  return b.verify(circuit, proof, publicInputs);
}

/**
 * Gloam's funds witness (it fills 4 note slots) for one note, in the shape of Cloak's one-note funds circuit:
 * public [root, asset, threshold, context, nullifier].
 */
export async function buildOneNoteFundsWitness(args: { asset: `0x${string}`; threshold: bigint; context: bigint; note: { secretHex: Hex; amount: bigint; path: gloam.PoseidonMerklePath } }) {
  const w = await gloam.buildFundsWitness({ asset: args.asset, threshold: args.threshold, context: args.context, notes: [args.note] });
  const ci = w.circomInput as Record<string, string | string[] | string[][]>;
  const circomInput = {
    root: ci.root,
    asset: ci.asset,
    threshold: ci.threshold,
    context: ci.context,
    nullifier: (ci.nullifier as string[])[0],
    secret: (ci.secret as string[])[0],
    amount: (ci.amount as string[])[0],
    pathElements: (ci.pathElements as string[][])[0],
    pathIndices: (ci.pathIndices as string[][])[0],
  };
  return { circomInput, publicInputs: [w.publicInputs.root, w.publicInputs.asset, args.threshold, args.context, w.publicInputs.nullifiers[0]!], blocker: w.blocker };
}
