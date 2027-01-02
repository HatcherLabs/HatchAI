import { sampleSwap } from "../packages/ui/defi.js";
import { tokenPrograms } from "../packages/solana/rpc.ts";
import { packet } from "./activity-fixture.ts";
export const tableKey = "cGfHiC6Kgg3FpFZvgwGcswsCRtp4aBP2fzuXRQPizuN";
export const tableBytes = Buffer.from(
  "AQAAAP//////////ZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDBpuIV/6rgYT7aH9jRhjANdrEOdwa6ztVmKDwAAAAAAHG+nrzvtutOj1l82qryXQxsbvkwtL24OR8pgIDRS9dYQbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCptD/6J/XX9kp0wJsfKVh53ksJqzbfyd1RSzIap7OM5egEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBA==",
  "base64",
);
export function tableResponse(slot = 123, bytes = tableBytes) {
  return packet({
    context: { slot },
    value: [
      {
        owner: "AddressLookupTab1e1111111111111111111111111",
        executable: false,
        data: [bytes.toString("base64"), "base64"],
      },
    ],
  });
}
export function swapResponse(slot = 124) {
  const { writable, readonly } = sampleSwap.resolved;
  const balance = (i: number, amount: string) => ({
    accountIndex: i,
    owner: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",
    mint: readonly[i - 2],
    programId: tokenPrograms["SPL Token"],
    uiTokenAmount: { decimals: i === 2 ? 9 : 6, amount },
  });
  return packet({
    context: { slot },
    value: {
      fee: 5000,
      err: null,
      loadedAddresses: { writable, readonly },
      unitsConsumed: 72000,
      preBalances: [1000000000, 1, 102039280, 2039280, 1, 1, 1, 1, 1],
      postBalances: [999995000, 1, 2039280, 2039280, 100000001, 1, 1, 1, 1],
      preTokenBalances: [balance(2, "100000000"), balance(3, "1000")],
      postTokenBalances: [balance(2, "0"), balance(3, "15961000")],
    },
  });
}
