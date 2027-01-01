export const wallet = "1".repeat(31) + "2",
  peer = "1".repeat(31) + "3";
export function entry(slot: number, failed = false) {
  return {
    signature: "1".repeat(63) + "23456789ABCDEF"[slot],
    slot,
    blockTime: 1798804800 + slot * 20,
    err: failed ? { InstructionError: [0, "Custom"] } : null,
    confirmationStatus: "finalized",
  };
}
export function transfer(slot: number, incoming = true, failed = false) {
  const { signature, err } = entry(slot, failed);
  const [source, destination] = incoming ? [peer, wallet] : [wallet, peer];
  return {
    slot,
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [
          { pubkey: source, signer: true },
          { pubkey: destination, signer: false },
          { pubkey: "1".repeat(32), signer: false },
        ],
        instructions: [
          {
            programId: "1".repeat(32),
            parsed: {
              type: "transfer",
              info: { source, destination, lamports: 2000000000 },
            },
          },
        ],
      },
    },
    meta: {
      err,
      fee: 5000,
      preBalances: [3000005000, 100000000, 1],
      postBalances: failed
        ? [3000000000, 100000000, 1]
        : [1000000000, 2100000000, 1],
      postTokenBalances: [{ uiTokenAmount: { uiAmount: 1.55 } }],
    },
  };
}
export function packet(result: unknown) {
  return { id: 1, jsonrpc: "2.0", result };
}
