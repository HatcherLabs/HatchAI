import { wallet, peer, entry, packet } from "./activity-fixture.ts";
import { tokenPrograms, type Program } from "../packages/solana/rpc.ts";
const key = (last: string) => "1".repeat(31) + last;
export const mint = key("4"),
  mint22 = key("5"),
  account = key("6"),
  other = key("7"),
  account22 = key("8"),
  dest = key("9");
export const spl = "SPL Token",
  extended = "Token-2022";
export function portfolioPacket(
  program: Program,
  slot = 1,
  quantity = "12000",
) {
  const token = program === spl ? mint : mint22;
  function row(pubkey: string, amount: string, frozen = false) {
    return {
      pubkey,
      account: {
        owner: tokenPrograms[program],
        data: {
          parsed: {
            type: "account",
            info: {
              mint: token,
              owner: wallet,
              state: frozen ? "frozen" : "initialized",
              tokenAmount: { amount, decimals: 2, uiAmount: 8.77 },
            },
          },
        },
      },
    };
  }
  return packet({
    context: { slot },
    value:
      program === spl
        ? [row(account, quantity), row(other, "500", true)]
        : [row(account22, quantity)],
  });
}
export function tokenTransaction(
  program: Program = "SPL Token",
  incoming = false,
  fee = "0",
) {
  const programId = tokenPrograms[program],
    id = program === spl ? mint : mint22,
    local = program === spl ? account : account22;
  const [source, destination] = incoming ? [dest, local] : [local, dest];
  const balance = (accountIndex: number, amount: string) => ({
    accountIndex,
    programId,
    mint: id,
    owner: accountIndex === 1 ? wallet : peer,
    uiTokenAmount: { amount, decimals: 2 },
  });
  const credit = (2500n - BigInt(fee)).toString();
  return packet({
    slot: 2,
    transaction: {
      signatures: [entry(2).signature],
      message: {
        accountKeys: [wallet, local, dest, id, programId].map((pubkey) => ({
          pubkey,
        })),
        instructions: [
          {
            programId,
            parsed: {
              type: "transferChecked",
              info: {
                source,
                destination,
                mint: id,
                tokenAmount: { amount: "2500", decimals: 2 },
              },
            },
          },
        ],
      },
    },
    meta: {
      err: null,
      preTokenBalances: [
        balance(1, incoming ? "0" : "12000"),
        balance(2, incoming ? "2500" : "0"),
      ],
      postTokenBalances: [
        balance(1, incoming ? credit : "9500"),
        balance(2, incoming ? "0" : credit),
      ],
    },
  });
}
export function simulatedTokens(
  method: string,
  params: unknown[],
  tick: boolean,
) {
  if (method === "getTokenAccountsByOwner") {
    const program =
      (params[1] as { programId: string }).programId === tokenPrograms[spl]
        ? spl
        : extended;
    return portfolioPacket(
      program,
      tick ? 2 : 1,
      program === extended ? "8050" : tick ? "9500" : "12000",
    );
  }
  if (method === "getSignaturesForAddress" && params[0] === account)
    return packet([entry(2)]);
  if (method === "getTransaction" && params[0] === entry(2).signature)
    return tokenTransaction();
}
