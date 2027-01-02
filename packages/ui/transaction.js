// Shared by the offline preview and the host's independent input check.
import { jupiter, swapInstruction } from "./jupiter.js";
// Input is a serialized transaction with zero-filled signature slots.
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const system = "11111111111111111111111111111111";
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const extended = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export function address(bytes) {
  let n = 0n,
    zeros = 0,
    out = "";
  for (const byte of bytes) {
    if (!n && !byte) zeros++;
    n = n * 256n + BigInt(byte);
  }
  while (n) {
    out = alphabet[Number(n % 58n)] + out;
    n /= 58n;
  }
  return "1".repeat(zeros) + out;
}

function requireValid(condition) {
  if (!condition)
    throw Error(
      "Use a complete unsigned Solana transaction in standard Base64 (up to 1,232 bytes).",
    );
}

export function readPacket(input) {
  requireValid(typeof input === "string" && input.length <= 4096);
  const encoded = input.replace(/[ \t\r\n]/g, "");
  requireValid(
    encoded.length > 0 &&
      encoded.length <= 1644 &&
      /^[a-zA-Z0-9+/]+={0,2}$/.test(encoded) &&
      encoded.length % 4 !== 1,
  );
  const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  const raw = atob(padded);
  requireValid(raw.length <= 1232 && btoa(raw) === padded);
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  let offset = 0;
  function take(n) {
    requireValid(offset + n <= bytes.length);
    const start = offset;
    offset += n;
    return bytes.subarray(start, offset);
  }
  function byte() {
    return take(1)[0];
  }
  // A canonical short-u16 length fitting in this packet needs at most two bytes.
  function size() {
    const a = byte();
    if (a < 128) return a;
    const b = byte();
    requireValid(b > 0 && b < 128);
    return (a & 127) + 128 * b;
  }
  const slots = size();
  requireValid(slots > 0);
  const signatures = take(slots * 64);
  const prefix = byte();
  if (prefix > 128)
    throw Error("Only legacy and version 0 messages are supported.");
  const version = prefix === 128 ? "v0" : "Legacy";
  const required = prefix === 128 ? byte() : prefix;
  const signedReadOnly = byte(),
    unsignedReadOnly = byte(),
    count = size();
  requireValid(
    required === slots &&
      signedReadOnly < slots &&
      slots + unsignedReadOnly <= count &&
      count <= 256,
  );
  if (signatures.some(Boolean))
    throw Error(
      "Signed or partially signed transaction. Export an unsigned copy instead.",
    );
  const keys = Array.from({ length: count }, (_, i) => ({
    key: address(take(32)),
    signer: i < slots,
    writable:
      i < slots ? i < slots - signedReadOnly : i < count - unsignedReadOnly,
  }));
  requireValid(new Set(keys.map((k) => k.key)).size === count);
  take(32); // recent blockhash
  const total = size();
  requireValid(total > 0 && total <= 64);
  const rows = Array.from({ length: total }, () => {
    const index = byte();
    requireValid(index > 0 && index < count);
    const accounts = Array.from(take(size()));
    return { program: keys[index].key, accounts, data: take(size()) };
  });
  const tables = prefix === 128 ? size() : 0;
  requireValid(tables <= 8);
  let loaded = 0;
  const lookups = Array.from({ length: tables }, () => {
    const table = address(take(32)),
      writable = Array.from(take(size())),
      readonly = Array.from(take(size()));
    const indexes = [...writable, ...readonly];
    requireValid(indexes.length && new Set(indexes).size === indexes.length);
    loaded += indexes.length;
    return { table, writable, readonly };
  });
  requireValid(
    loaded + count <= 256 &&
      new Set(lookups.map((t) => t.table)).size === tables,
  );
  requireValid(offset === bytes.length);
  for (const row of rows)
    requireValid(row.accounts.every((i) => i < count + loaded));
  return { version, keys, rows, base64: padded, lookups };
}

/** @param {unknown} input
 * @param {{slot:number,writable:string[],readonly:string[]}} [resolved] */
export function unsignedPacket(input, resolved) {
  const { version, keys, rows, base64: padded, lookups } = readPacket(input);
  if (lookups.length && !resolved)
    throw Error("Resolve address lookup tables before preview.");
  if (resolved) {
    requireValid(
      lookups.length &&
        Number.isSafeInteger(resolved.slot) &&
        resolved.slot > 0,
    );
    // v0 groups all loaded writable keys before any read-only keys.
    for (const group of ["writable", "readonly"]) {
      const addresses = resolved[group];
      requireValid(
        Array.isArray(addresses) &&
          addresses.length === lookups.reduce((n, t) => n + t[group].length, 0),
      );
      for (const key of addresses) {
        requireValid(
          typeof key === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key),
        );
        keys.push({ key, signer: false, writable: group === "writable" });
      }
    }
    requireValid(new Set(keys.map((k) => k.key)).size === keys.length);
  }
  return { version, keys, rows, base64: padded };
}

function amount(value, decimals) {
  if (!decimals) return String(value);
  const digits = String(value).padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return digits.slice(0, -decimals) + (fraction ? "." + fraction : "");
}

function describe({ program, accounts, data }, keys) {
  const refs = accounts.map((i) => keys[i]);
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const instruction = (title, labels, extra = {}) => ({
    program,
    title,
    fields: labels.map((label, i) => [label, refs[i].key]),
    ...extra,
  });
  const unknown = () =>
    instruction(
      "Unrecognized instruction",
      refs.map((_, i) => "Account " + (i + 1)),
      { unknown: true },
    );
  if (
    program === system &&
    data.length === 12 &&
    view.getUint32(0, true) === 2 &&
    refs.length === 2 &&
    refs[0].signer &&
    refs.every((r) => r.writable) &&
    accounts[0] !== accounts[1]
  ) {
    return instruction("Transfer SOL", ["From", "To"], {
      amount: amount(view.getBigUint64(4, true), 9) + " SOL",
    });
  }
  if (program === jupiter) {
    const swap = swapInstruction(program, data, refs, token, extended);
    if (!swap)
      return { ...unknown(), title: "Unsupported Jupiter instruction" };
    return {
      title: "Jupiter swap",
      program,
      kind: swap.version,
      swap,
      fields: [
        ["Source token account", swap.source],
        ["Destination token account", swap.destination],
      ],
      warning:
        "Review the route and remaining accounts. Pool effects and the final recipient are unverified.",
    };
  }
  if (program !== token && program !== extended) return unknown();
  const kind = program === token ? "SPL Token" : "Token-2022";
  const tag = data[0];
  const auth = (n) =>
    refs.length === n && refs[0].writable && refs[n - 1].signer;
  if ([3, 4, 12, 13].includes(tag)) {
    const checked = tag >= 12,
      approve = tag === 4 || tag === 13;
    if (data.length !== (checked ? 10 : 9) || !auth(checked ? 4 : 3))
      return unknown();
    const target = checked ? 2 : 1;
    if (
      !approve &&
      (!refs[target].writable || accounts[0] === accounts[target])
    )
      return unknown();
    const value = view.getBigUint64(1, true);
    const labels = [
      "Source account",
      ...(checked ? ["Mint"] : []),
      approve ? "Delegate" : "Destination account",
      "Authority",
    ];
    return instruction(
      approve ? "Approve delegate" : "Transfer tokens",
      labels,
      {
        kind,
        amount: checked
          ? amount(value, data[9]) + " tokens"
          : String(value) + " raw units",
        note: checked
          ? "Declared decimals · " + data[9]
          : "Mint and decimals are absent from this instruction.",
        warning: approve
          ? (value === 18446744073709551615n ? "Maximum allowance. " : "") +
            "This delegate could spend tokens from the source account."
          : undefined,
      },
    );
  }
  if (tag === 5 && data.length === 1 && auth(2))
    return instruction("Revoke delegate", ["Token account", "Authority"], {
      kind,
    });
  if (tag === 9 && data.length === 1 && auth(3) && refs[1].writable)
    return instruction(
      "Close token account",
      ["Account", "SOL recipient", "Authority"],
      {
        kind,
        warning: "Closing sends the account’s remaining SOL to the recipient.",
      },
    );
  if (
    tag === 6 &&
    auth(2) &&
    data[1] < 4 &&
    ((data[2] === 0 && data.length === 3) ||
      (data[2] === 1 && data.length === 35))
  ) {
    const role = [
      "mint authority",
      "freeze authority",
      "account owner",
      "close authority",
    ][data[1]];
    const change = instruction(
      "Change " + role,
      ["Account or mint", "Current authority"],
      {
        kind,
        warning: data[2]
          ? "Control would move to another address."
          : "This requests removal of an authority. Some changes are permanent.",
      },
    );
    change.fields.push([
      "Requested authority",
      data[2] ? address(data.subarray(3)) : "None",
    ]);
    return change;
  }
  return unknown();
}

export function previewTransaction(input, resolved) {
  const { version, keys, rows } = unsignedPacket(input, resolved);
  const instructions = rows.map((row) => describe(row, keys));
  return {
    version,
    keys,
    instructions,
    unknown: instructions.filter((r) => r.unknown).length,
    warnings: instructions.filter((r) => r.warning).length,
  };
}
