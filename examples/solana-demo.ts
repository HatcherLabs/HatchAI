import { example } from "../packages/solana/index.ts";

const sample = example();
console.log("Solana Operator · Offline example · Simulated data");
console.table(
  sample.accounts.map((a) => ({
    Account: a.label,
    "Native SOL": a.sol,
    "Change in SOL over 24h": a.change,
    "Sample slot": a.slot,
  })),
);
console.log(
  "The rewards account fell by 2 SOL. Check its transfers before attributing the difference.",
);
