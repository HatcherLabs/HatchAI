import {
  readQuote,
  percent,
  wrapped,
  usdc,
  quoteInput,
  quoteProvider,
} from "./jupiter.js";

export const sampleSwap = {
  transaction:
    "AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQABAgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBBHnVW/IxwG7udMVuzmgVB/2xst6j9I5RArHNola8E48ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAEBCwACAwUGBwcBCAEEJ7tk+swxxK8UAOH1BQAAAAAAJPQAAAAAADIAAAAAAAEAAAAHECcAAQEJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQMAAQYEAgMEBQ==",
  resolved: {
    slot: 123,
    writable: [
      "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR",
      "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8",
      "GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq",
    ],
    readonly: [
      "So11111111111111111111111111111111111111112",
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf",
    ],
  },
};
export const sampleQuote = JSON.stringify({
  inputMint: wrapped,
  outputMint: usdc,
  inAmount: "100000000",
  outAmount: "16000000",
  swapMode: "ExactIn",
  otherAmountThreshold: "15920000",
  slippageBps: 50,
  priceImpactPct: "0.0035",
  contextSlot: 123,
});

function quantity(n, mint) {
  const decimals = mint === wrapped ? 9 : mint === usdc ? 6 : 0;
  if (!decimals) return n + " raw units";
  const digits = n.padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return (
    digits.slice(0, -decimals) +
    (fraction ? "." + fraction : "") +
    (mint === wrapped ? " wSOL" : " USDC")
  );
}

// Preserve the sign even when the magnitude is below the display precision.
export function displayImpact(impact) {
  if (!impact) return "Unavailable";
  const n = Number(impact.slice(0, -1));
  if (n === 0) return "0%";
  if (Math.abs(n) < 0.0001)
    return n < 0 ? "between −0.0001% and 0%" : "below 0.0001%";
  return n.toFixed(4) + "%";
}

export function defiPages(panel) {
  const { draw, click, text, node, error } = panel;
  const title = (s) => node("strong", "sw-source", s);
  const key = (s) => node("div", "sw-address", s);
  function card(t) {
    const box = node("section", "sw-account"),
      out = t.mode === "ExactOut";
    box.append(
      title(
        (out ? "Exact output" : "Exact input") +
          " · " +
          (t.steps
            ? "Instruction"
            : t.checked
              ? "Jupiter snapshot"
              : "Pasted quote"),
      ),
      node(
        "div",
        "sw-balance",
        quantity(t.input, t.from) + " → " + quantity(t.output, t.to),
      ),
      node("div", "", "Slippage tolerance · " + percent(t.slippage)),
      node(
        "div",
        "",
        (t.steps ? "Indicative " : "Quoted ") +
          (out ? "maximum input" : "minimum output") +
          " · " +
          quantity(t.threshold ?? t.limit, out ? t.from : t.to),
      ),
      node("div", "", "Platform fee · " + percent(t.fee)),
    );
    if (t.positive)
      box.append(
        node("div", "", "Positive slippage parameter · " + percent(t.positive)),
      );
    if (t.steps) {
      box.append(title(t.shared ? "Shared account route" : "Route"));
      for (const s of t.steps)
        box.append(
          node(
            "div",
            "",
            s.venue +
              " · " +
              percent(s.weight) +
              " · " +
              s.start +
              " → " +
              s.finish,
          ),
        );
      box.append(
        node(
          "small",
          "",
          "Numbers identify route legs. Bounds use whole raw units and may differ by rounding. Price impact requires a separate quote.",
        ),
      );
    }
    if (t.slippage === 10000)
      box.append(
        node(
          "strong",
          "sw-status",
          "Full 100% slippage tolerance. Review before proceeding.",
        ),
      );
    box.append(
      key("Input mint · " + (t.from ?? "Unavailable in this instruction")),
      key("Output mint · " + t.to),
    );
    return box;
  }
  function quote(back, swap, sample = false) {
    const input = node("textarea", "aw-field");
    input.rows = 5;
    input.placeholder = "Paste Jupiter quote JSON";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", "Jupiter quote JSON");
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    const read = () => {
      let q;
      try {
        q = readQuote(input.value, swap);
      } catch {
        error.textContent =
          "Check the Jupiter v1 quote, amounts, mints, slippage and threshold.";
        return;
      }
      input.value = "";
      draw(
        "Jupiter quote",
        back,
        [
          title(
            sample
              ? "Offline example · Simulated quote"
              : "Local review · Unverified quote",
          ),
          q.mismatches.length
            ? node(
                "strong",
                "sw-status",
                "Mismatch · " + q.mismatches.join(", "),
              )
            : swap &&
              text(
                swap.from
                  ? "Amounts, mints, mode, fee and slippage match. The route and quote source are unverified."
                  : "Partial comparison. This instruction omits the input mint.",
              ),
          node(
            "div",
            "sw-balance",
            "Reported price impact · " + (q.impact ?? "Unavailable"),
          ),
          text(
            "Impact comes from the pasted quote. It can be stale or altered. Slippage is the tolerance for a change at execution.",
          ),
          q.slot && title("Quote slot " + q.slot),
          card(q),
        ],
        [click(swap ? "Back to swap" : "Back to preview", back)],
      );
    };
    if (sample) {
      input.value = sampleQuote;
      return read();
    }
    draw(
      "Review Jupiter quote",
      back,
      [
        title("On this device only"),
        text(
          "Paste a Jupiter Metis v1 quote response. Do not paste API keys or wallet secrets. This review stays offline.",
        ),
        input,
        !swap &&
          click(
            "Try sample quote",
            () => quote(back, undefined, true),
            "aw-link",
          ),
      ],
      [click(swap ? "Compare locally" : "Read quote", read)],
    );
  }
  function live(back, api, revision, asset = "wSOL", value = "0.1") {
    const other = asset === "wSOL" ? "USDC" : "wSOL";
    const amount = node("input", "aw-field");
    amount.value = value;
    amount.inputMode = "decimal";
    amount.autocomplete = "off";
    amount.maxLength = 24;
    amount.setAttribute("aria-label", "Amount in " + asset);
    const review = () => {
      const value = amount.value.trim().replace(",", ".");
      let pair;
      try {
        pair = quoteInput(asset, value);
      } catch {
        error.textContent =
          "Enter a positive " +
          asset +
          " amount with up to " +
          (asset === "wSOL" ? 9 : 6) +
          " decimal places.";
        return;
      }
      const edit = () => live(back, api, revision, asset, value);
      const request = () =>
        panel.once(async () => {
          error.textContent = "Requesting a quote…";
          try {
            const { quote: q } = await api("solanaWatch", {
              action: "quote",
              provider: quoteProvider,
              asset,
              amount: value,
              revision,
            });
            draw(
              "Jupiter quote",
              back,
              [
                title(
                  q.provider +
                    " · " +
                    new Date(q.checked).toLocaleString("en-US"),
                ),
                card(q),
                title("Reported price impact · " + displayImpact(q.impact)),
                text(
                  "This snapshot can change immediately. Jupiter sets the tolerance. Network costs are excluded. No order was placed.",
                ),
                click("New quote", edit, "aw-link"),
              ],
              [click("Back to watchlist", back)],
            );
          } catch {
            error.textContent =
              "Quote unavailable. Wait a few seconds and try again, or reopen the watchlist.";
          }
        });
      draw(
        "Review quote request",
        edit,
        [
          title("Jupiter · " + quoteProvider),
          node(
            "div",
            "sw-balance",
            quantity(pair.amount, pair.inputMint) + " → " + other,
          ),
          text(
            "One request shares the two mints, the input amount and the host’s IP address with Jupiter. No wallet address, API key or transaction is sent.",
          ),
          key("Input mint · " + pair.inputMint),
          key("Output mint · " + pair.outputMint),
        ],
        [click("Get quote once", request)],
      );
    };
    draw(
      "Live Jupiter quote",
      back,
      [
        title("Solana Mainnet · Exact input"),
        node("div", "sw-balance", asset + " → " + other),
        click(
          "Switch to " + other + " → " + asset,
          () =>
            live(back, api, revision, other, asset === "wSOL" ? "10" : "0.1"),
          "aw-link",
        ),
        title("Amount in " + asset),
        amount,
        text(
          "Check an indicative rate without connecting a wallet. You can review what Jupiter receives before you request a price.",
        ),
      ],
      [click("Review request", review)],
    );
  }
  return { card, quote, live };
}
