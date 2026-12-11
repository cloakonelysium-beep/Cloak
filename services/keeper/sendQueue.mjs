// One send at a time from the keeper's wallet. The wallet picks each transaction's nonce from the chain, so two sends
// started together (the relay answering two people at once, or the relay and an auction job) can both pick the same
// nonce, and one of them fails. Found by the mainnet-fork stress run (e2e-gloam/part31-mainnet-stress.mjs, Dec 4, since retired).
//
// inTurn(walletClient) returns the same client with writeContract and sendTransaction queued: each waits for the one
// before it to be accepted by the RPC (not mined), so the queue moves at the RPC's pace and nothing else changes. The
// client's own internals keep calling the unqueued originals, so a queued writeContract never waits on itself.

/** A queue: run(fn) starts fn once every earlier fn has finished, whatever their outcome. */
export function makeQueue() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => {});
    return run;
  };
}

/** `walletClient` with its sends queued, one at a time. */
export function inTurn(walletClient) {
  const turn = makeQueue();
  return {
    ...walletClient,
    writeContract: (args) => turn(() => walletClient.writeContract(args)),
    sendTransaction: (args) => turn(() => walletClient.sendTransaction(args)),
    deployContract: (args) => turn(() => walletClient.deployContract(args)),
  };
}
