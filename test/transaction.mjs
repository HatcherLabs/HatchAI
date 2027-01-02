import test from "node:test";
import assert from "node:assert/strict";
import { previewTransaction as preview } from "../packages/ui/transaction.js";
import { sampleTransaction } from "../packages/ui/preview.js";
import { tokenPrograms } from "../packages/solana/rpc.ts";

function key(value) {
  let n = 0n;
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  for (const digit of value) n = n * 58n + BigInt(alphabet.indexOf(digit));
  return Buffer.from(n.toString(16).padStart(64, "0"), "hex");
}
const zero = Buffer.alloc(32);
const max = Buffer.alloc(8, 255);
const mint = Buffer.alloc(32, 3);
function tx({
  version = 0,
  program = key(tokenPrograms["SPL Token"]),
  data = [12, ...max, 6],
  refs = [1, 3, 2, 0],
  tables = [0],
  header = [1, 0, 2],
  signer = Buffer.alloc(32, 1),
} = {}) {
  return Buffer.from([
    1,
    ...Buffer.alloc(64),
    ...(version === null ? [] : [128 + version]),
    ...header,
    5,
    ...signer,
    ...Buffer.alloc(32, 2),
    ...Buffer.alloc(32, 4),
    ...mint,
    ...program,
    ...Buffer.alloc(32, 8),
    1,
    4,
    refs.length,
    ...refs,
    data.length,
    ...data,
    ...(version === null ? [] : tables),
  ]);
}
const decode = (opts) => preview(tx(opts).toString("base64"));
const instruction = (opts) => decode(opts).instructions[0];

test("legacy sample reveals a transfer and a separate delegate approval in order", () => {
  const { version, instructions, keys, unknown, warnings } =
    preview(sampleTransaction);
  assert.equal(version, "Legacy");
  assert.equal(unknown, 0);
  assert.equal(warnings, 1);
  assert.equal(keys[0].key, "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi");
  assert.equal(instructions[0].amount, "0.25 SOL");
  assert.equal(instructions[0].fields[1][1], keys[1].key);
  assert.equal(instructions[1].amount, "18446744073709551615 raw units");
  assert.match(instructions[1].warning, /Maximum allowance/);
  assert.equal(instructions[1].fields[1][1], keys[3].key);
});
test("v0 transactions preserve signer, write flags, mint and u64 precision across token programs", () => {
  for (const [kind, id] of Object.entries(tokenPrograms)) {
    const view = decode({ program: key(id) });
    assert.equal(view.version, "v0");
    assert.deepEqual(
      view.keys.map((x) => x.writable),
      [true, true, true, false, false],
    );
    assert.deepEqual(
      view.keys.map((x) => x.signer),
      [true, false, false, false, false],
    );
    const [ix] = view.instructions;
    assert.equal(ix.kind, kind);
    assert.equal(ix.fields[1][1], view.keys[3].key);
    assert.equal(ix.amount, "18446744073709.551615 tokens");
  }
  assert.equal(
    instruction({ refs: [1, 2, 0], data: [3, ...max] }).amount,
    "18446744073709551615 raw units",
  );
  assert.match(instruction({ data: [13, ...max, 9] }).warning, /delegate/);
});
test("distinguishes changing authority, removing authority, revoking allowance and closing an account", () => {
  const refs = [1, 0];
  const change = instruction({ refs, data: [6, 2, 1, ...mint] });
  assert.equal(change.title, "Change account owner");
  assert.equal(change.fields[2][1], decode().keys[3].key);
  assert.equal(instruction({ refs, data: [6, 1, 0] }).fields[2][1], "None");
  assert.equal(instruction({ refs, data: [5] }).title, "Revoke delegate");
  assert.match(instruction({ refs: [1, 2, 0], data: [9] }).warning, /SOL/);
});
test("unknown programs, extra accounts, invalid permissions and unusual layouts stay incomplete", () => {
  for (const opts of [
    { program: Buffer.alloc(32, 9) },
    { data: [12, ...max, 6, 0] },
    { refs: [1, 3, 2, 0, 0] },
    { refs: [1, 3, 1, 0] },
    { header: [1, 0, 3] },
    { refs: [1, 3, 2, 2] },
    { data: [6, 2, 1], refs: [1, 0] },
  ]) {
    const result = decode(opts);
    assert.equal(result.unknown, 1);
    assert.equal(result.instructions[0].amount, undefined);
  }
  const bytes = Buffer.from(sampleTransaction, "base64");
  bytes[bytes.length - 9] = 99;
  const mixed = preview(bytes.toString("base64"));
  assert.equal(mixed.unknown, 1);
  assert.equal(mixed.instructions[0].amount, "0.25 SOL");
});
test("rejects signatures, unresolved addresses, invalid indexes, headers and duplicate keys", () => {
  const signed = tx();
  signed[1] = 1;
  assert.throws(() => preview(signed.toString("base64")), /partially signed/);
  assert.throws(
    () => decode({ tables: [1, ...zero, 1, 0, 0] }),
    /lookup tables/,
  );
  for (const opts of [
    { version: 1 },
    { refs: [5] },
    { header: [1, 1, 0] },
    { header: [2, 0, 2] },
    { signer: mint },
    { tables: [] },
    { tables: [0, 0] },
  ])
    assert.throws(() => decode(opts));
});
test("rejects every truncated prefix, excess data, malformed lengths and invalid Base64", () => {
  const b = tx();
  for (let i = 0; i < b.length; i++)
    assert.throws(() => preview(b.subarray(0, i).toString("base64")));
  for (const input of [
    "",
    null,
    "1234:",
    "a",
    "A".repeat(4097),
    Buffer.alloc(1233).toString("base64"),
    Buffer.from([129, 0, ...b.subarray(1)]).toString("base64"),
  ])
    assert.throws(() => preview(input));
  assert.deepEqual(
    preview(" \n" + sampleTransaction.replace(/=+$/, "")),
    preview(sampleTransaction),
  );
});
