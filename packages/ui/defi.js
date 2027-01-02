import { readQuote, percent } from "./jupiter.js";
const wrapped = "So11111111111111111111111111111111111111112";
const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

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
          (t.steps ? "Instruction" : "Pasted quote"),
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
          "Paste a Jupiter Metis v1 quote response. Do not paste API keys or wallet secrets. HatchAI does not fetch prices or upload the quote.",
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
  return { card, quote };
}
