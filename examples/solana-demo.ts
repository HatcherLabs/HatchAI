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
console.log("Treasury · Sample token portfolio");
console.table(
  sample.tokens.sections.flatMap(
    (s) =>
      s.holdings?.map((h) => ({
        Program: s.program,
        Mint: h.mint,
        Tokens: h.amount,
      })) ?? [],
  ),
);
console.log("Treasury · Sample transactions");
console.log(
  "Simulated market subtotal · $" +
    sample.market.subtotal +
    " · " +
    sample.market.priced +
    " of " +
    sample.market.positions.length +
    " positions priced",
);
for (const row of sample.activity.rows)
  console.log(row.description, "Net", row.net, "SOL");
