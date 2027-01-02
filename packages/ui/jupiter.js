// Jupiter Aggregator v6 Anchor discriminators and account layouts.
// Only parse known route-plan variants. A guessed tail offset could turn
// arbitrary data into an apparently valid amount or slippage limit.
export const jupiter = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
export const quoteProvider = "api.jup.ag";
export const wrapped = "So11111111111111111111111111111111111111112";
export const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// The only network inputs are a selected pair and a positive decimal amount.
export function quoteInput(asset, amount) {
  ensure(asset === "wSOL" || asset === "USDC");
  const sol = asset === "wSOL",
    places = sol ? 9 : 6;
  ensure(
    typeof amount === "string" &&
      /^(0|[1-9]\d{0,13})(\.\d{1,9})?$/.test(amount),
  );
  const [whole, fraction = ""] = amount.split(".");
  ensure(fraction.length <= places);
  const raw = BigInt(whole + fraction.padEnd(places, "0"));
  ensure(raw > 0n && raw <= 18446744073709551615n);
  return {
    inputMint: sol ? wrapped : usdc,
    outputMint: sol ? usdc : wrapped,
    amount: String(raw),
  };
}

const eventAuthority = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";
const layouts = new Map([
  ["229,23,203,151,122,227,173,42", {}],
  ["208,51,239,151,123,43,237,92", { out: true }],
  ["193,32,155,51,65,214,156,129", { shared: true }],
  ["176,209,105,168,154,125,69,62", { shared: true, out: true }],
  ["187,100,250,204,49,196,175,20", { v2: true }],
  ["157,138,184,82,21,244,243,36", { v2: true, out: true }],
  ["209,152,83,147,124,254,216,233", { v2: true, shared: true }],
  ["53,96,229,202,216,187,250,24", { v2: true, shared: true, out: true }],
]);
const venues = {
  0: "Saber",
  3: "Token Swap",
  7: "Raydium",
  9: "Lifinity",
  12: "Serum",
  17: "Orca Whirlpool",
  19: "Meteora",
  25: "Lifinity V2",
  26: "Raydium CLMM",
  28: "Phoenix",
  38: "Meteora DLMM",
  39: "OpenBook V2",
  40: "Raydium CLMM V2",
  46: "Raydium CP",
  47: "Orca Whirlpool V2",
  49: "Pump",
  50: "Pump",
  61: "SolFi",
  72: "PumpSwap",
  73: "PumpSwap",
  75: "Meteora DLMM V2",
  77: "Meteora DAMM V2",
  87: "HumidiFi",
  89: "Tessera",
  92: "PumpSwap V2",
  93: "PumpSwap V2",
  95: "SolFi V2",
  99: "PumpSwap V3",
  100: "PumpSwap V3",
  105: "Raydium V2",
  118: "HumidiFi V2",
  193: "PumpSwap V4",
  194: "PumpSwap V4",
};
function ensure(ok) {
  if (!ok) throw Error("Unsupported Jupiter data");
}
export function percent(bps) {
  return (bps / 100).toFixed(2) + "%";
}
function totals(input, output, slippage, fee, mode) {
  ensure(
    input > 0n &&
      output > 0n &&
      Number.isInteger(slippage) &&
      slippage >= 0 &&
      slippage <= 10000 &&
      Number.isInteger(fee) &&
      fee >= 0 &&
      fee <= 10000,
  );
  const out = mode === "ExactOut";
  const product =
    (out ? input : output) * BigInt(out ? 10000 + slippage : 10000 - slippage);
  return {
    input: String(input),
    output: String(output),
    mode,
    slippage,
    fee,
    limit: String(out ? (product + 9999n) / 10000n : product / 10000n),
  };
}

export function swapInstruction(program, data, refs, token, extended) {
  if (program !== jupiter) return;
  const layout = layouts.get(data.subarray(0, 8).join(","));
  if (!layout) return;
  const { v2, shared, out } = layout;
  const [authority, source, destination, mintIn, mintOut, end] = v2
    ? shared
      ? [1, 2, 5, 6, 7, 12]
      : [0, 1, 2, 3, 4, 10]
    : shared
      ? [2, 3, 6, 7, 8, 13]
      : out
        ? [1, 2, 3, 5, 6, 11]
        : [1, 2, 3, null, 5, 9];
  if (
    refs.length <= end ||
    refs[end - 1].key !== jupiter ||
    refs[end - 2].key !== eventAuthority ||
    !refs[authority].signer ||
    !refs[source].writable ||
    !refs[destination].writable ||
    refs[source].key === refs[destination].key
  )
    return;
  if (
    v2
      ? ![mintOut + 1, mintOut + 2].every((i) =>
          [token, extended].includes(refs[i].key),
        )
      : refs[0].key !== token
  )
    return;
  const from = mintIn === null ? undefined : refs[mintIn].key,
    to = refs[mintOut].key;
  if (from === to) return;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  let pos = shared ? 9 : 8;
  const byte = () => view.getUint8(pos++);
  function short() {
    const n = view.getUint16(pos, true);
    pos += 2;
    return n;
  }
  function count() {
    const n = view.getUint32(pos, true);
    pos += 4;
    return n;
  }
  function quantity() {
    const n = view.getBigUint64(pos, true);
    pos += 8;
    return n;
  }
  function amounts() {
    const a = quantity(),
      b = quantity(),
      slippage = short(),
      fee = v2 ? short() : byte();
    const positive = v2 ? short() : undefined;
    ensure(!v2 || positive <= 10000);
    return {
      ...totals(
        out ? b : a,
        out ? a : b,
        slippage,
        fee,
        out ? "ExactOut" : "ExactIn",
      ),
      positive,
    };
  }
  try {
    const prefix = v2 && amounts();
    const length = count();
    ensure(length >= 1 && length <= 32);
    const steps = [];
    for (let i = 0; i < length; i++) {
      const tag = byte();
      ensure(venues[tag]);
      if ([87, 118].includes(tag)) quantity();
      if ([12, 17, 28, 39, 47, 61, 87, 89, 95, 118, 193, 194].includes(tag))
        ensure(byte() < 2);
      if (tag === 47 || tag === 75) {
        const present = tag === 47 ? byte() : 1;
        ensure(present <= 1);
        if (present) {
          const slices = count();
          ensure(slices <= 64);
          pos += 2 * slices;
        }
      }
      const weight = v2 ? short() : byte() * 100,
        start = byte(),
        finish = byte();
      ensure(weight > 0 && weight <= 10000 && start !== finish);
      steps.push({ venue: venues[tag], weight, start, finish });
    }
    const trade = prefix || amounts();
    ensure(pos === data.length);
    return {
      ...trade,
      from,
      to,
      source: refs[source].key,
      destination: refs[destination].key,
      steps,
      version: v2 ? "V2" : "V1",
      shared: !!shared,
    };
  } catch {
    return;
  }
}

function validKey(value) {
  ensure(
    typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value),
  );
  let n = 0n;
  for (const ch of value)
    n =
      n * 58n +
      BigInt(
        "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(
          ch,
        ),
      );
  ensure(
    value.match(/^1*/)[0].length +
      (n ? Math.ceil(n.toString(2).length / 8) : 0) ===
      32,
  );
}
function units(value) {
  ensure(
    typeof value === "string" &&
      /^(0|[1-9]\d{0,19})$/.test(value) &&
      BigInt(value) <= 18446744073709551615n,
  );
  return BigInt(value);
}
// The Metis v1 quote field is a decimal fraction. Convert without floating point.
function impact(value) {
  if (value == null) return;
  ensure(
    typeof value === "string" && /^(0(\.\d{1,24})?|1(\.0{1,24})?)$/.test(value),
  );
  const [whole, fraction = ""] = value.split(".");
  const digits = fraction.padEnd(2, "0"),
    tail = digits.slice(2).replace(/0+$/, "");
  return (
    String(Number(whole) * 100 + Number(digits.slice(0, 2))) +
    (tail ? "." + tail : "") +
    "%"
  );
}
export function readQuote(input, swap) {
  ensure(typeof input === "string" && input.length <= 65536);
  return parseQuote(JSON.parse(input), swap);
}
function parseQuote(q, swap) {
  validKey(q.inputMint);
  validKey(q.outputMint);
  ensure(
    q.inputMint !== q.outputMint &&
      ["ExactIn", "ExactOut"].includes(q.swapMode),
  );
  const fee = q.platformFee == null ? 0 : q.platformFee.feeBps;
  const trade = totals(
    units(q.inAmount),
    units(q.outAmount),
    q.slippageBps,
    fee,
    q.swapMode,
  );
  const threshold = units(q.otherAmountThreshold);
  const difference = threshold - BigInt(trade.limit);
  ensure(
    difference === 0n || difference === (trade.mode === "ExactOut" ? -1n : 1n),
  );
  if (q.contextSlot != null)
    ensure(Number.isSafeInteger(q.contextSlot) && q.contextSlot > 0);
  const mismatches = [];
  if (swap) {
    for (const k of ["mode", "input", "output", "slippage", "fee"])
      if (swap[k] !== trade[k]) mismatches.push(k);
    if (swap.from && q.inputMint !== swap.from) mismatches.push("input mint");
    if (q.outputMint !== swap.to) mismatches.push("output mint");
  }
  return {
    ...trade,
    from: q.inputMint,
    to: q.outputMint,
    impact: impact(q.priceImpactPct),
    slot: q.contextSlot,
    threshold: String(threshold),
    mismatches,
  };
}

// Swap v2 quote-only responses can have a signed fractional price impact.
// Return only the validated display fields, never route metadata or identifiers.
export function readLiveQuote(q, expected) {
  ensure(
    q.inputMint === expected.inputMint &&
      q.outputMint === expected.outputMint &&
      q.inAmount === expected.amount &&
      q.swapMode === "ExactIn" &&
      q.taker == null &&
      (q.transaction == null || q.transaction === "") &&
      q.errorCode == null &&
      q.errorMessage == null &&
      q.error == null &&
      Array.isArray(q.routePlan) &&
      q.routePlan.length > 0 &&
      Number.isInteger(q.feeBps) &&
      q.feeBps === (q.platformFee?.feeBps ?? 0),
  );
  const negative =
    typeof q.priceImpactPct === "string" && q.priceImpactPct.startsWith("-");
  const quote = parseQuote({
    ...q,
    priceImpactPct: negative ? q.priceImpactPct.slice(1) : q.priceImpactPct,
  });
  if (negative && quote.impact && quote.impact !== "0%")
    quote.impact = "-" + quote.impact;
  return quote;
}

// Compare account-level simulated net changes only for the two specified
// accounts. Never attribute a multi-instruction net change to a single swap.
export function compareNet(trade, keys, changes) {
  if (!trade.from || !changes) return;
  const raw = (account, mint) => {
    const row = changes.find(
      (r) => keys[r.index]?.key === account && r.mint === mint,
    );
    if (!row?.delta) return;
    const [whole, fraction = ""] = row.delta.split(".");
    return BigInt(whole + fraction.padEnd(row.decimals, "0"));
  };
  const debit = raw(trade.source, trade.from),
    credit = raw(trade.destination, trade.to);
  if (
    debit === undefined ||
    credit === undefined ||
    debit >= 0n ||
    credit <= 0n
  )
    return;
  const out = trade.mode === "ExactOut";
  if (out ? credit !== BigInt(trade.output) : -debit !== BigInt(trade.input))
    return;
  const quoted = BigInt(out ? trade.input : trade.output);
  const loss = out ? -debit - quoted : quoted - credit;
  const bps = (loss * 10000n) / quoted;
  return {
    over: loss * 10000n > quoted * BigInt(trade.slippage),
    difference:
      loss !== 0n && bps === 0n ? "<0.01%" : percent(Math.abs(Number(bps))),
    direction: loss > 0n ? "worse" : loss < 0n ? "better" : "unchanged",
  };
}
