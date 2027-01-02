import { previewTransaction, readPacket } from "./transaction.js";
import { compareNet } from "./jupiter.js";
import { defiPages, sampleSwap } from "./defi.js";

// Synthetic transfer followed by a maximum delegate allowance.
export const sampleTransaction =
  "AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAMGAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcCBAIAAQwCAAAAgLLmDgAAAAAFAwIDAAkE//////////8=";

export function previewPage(panel, watchlist, back, simulation) {
  const { draw, click, node, text, error } = panel;
  const defi = defiPages(panel);
  const key = (value) => node("div", "sw-address", value);
  const title = (s) => node("strong", "sw-source", s);
  const label = (address) =>
    watchlist.find((a) => a.address === address)?.label;
  function form() {
    const input = node("textarea", "aw-field");
    input.rows = 4;
    input.setAttribute("aria-label", "Unsigned transaction");
    input.placeholder = "Paste unsigned Base64 here";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocorrect", "off");
    input.setAttribute("autocapitalize", "off");
    const run = (sample) => {
      let result;
      try {
        const transaction = sample ? sampleTransaction : input.value;
        const { lookups } = readPacket(transaction);
        if (lookups.length) {
          input.value = "";
          return resolve(transaction, lookups);
        }
        result = { ...previewTransaction(transaction), transaction };
      } catch (e) {
        error.textContent = e.message;
        return;
      }
      input.value = "";
      show(result, sample);
    };
    draw(
      "Preview transaction",
      back,
      [
        title("On this device only"),
        text(
          "Paste a complete unsigned Solana transaction in Base64. Never enter private keys or recovery words.",
        ),
        input,
        text(
          "Local preview. Address lookups and simulation require separate approval. No signing or broadcast.",
        ),
        click("Try sample transaction", () => run(true), "aw-link"),
        click(
          "Try sample swap",
          () =>
            show(
              {
                ...previewTransaction(
                  sampleSwap.transaction,
                  sampleSwap.resolved,
                ),
                ...sampleSwap,
              },
              true,
            ),
          "aw-link",
        ),
        click("Review Jupiter quote", () => defi.quote(form), "aw-link"),
      ],
      [click("Read instructions", () => run(false))],
    );
  }
  function resolve(transaction, lookups) {
    draw(
      "Review address tables",
      form,
      [
        title(
          "Solana v0 · " +
            lookups.length +
            (lookups.length === 1 ? " lookup table" : " lookup tables"),
        ),
        text(
          "Your host receives the table addresses and requested indexes. Only table addresses go to Solana RPC, which sees the host IP. The transaction stays here until you approve simulation.",
        ),
        simulation
          ? title(simulation.provider)
          : text("Resume the agent to read address tables."),
        ...lookups.flatMap((t) => [
          key(t.table),
          text(
            "Writable indexes · " +
              (t.writable.join(", ") || "None") +
              " · Read-only indexes · " +
              (t.readonly.join(", ") || "None"),
          ),
        ]),
      ],
      simulation
        ? [
            click("Resolve once", () =>
              panel.once(async () => {
                try {
                  const resolved = await simulation.resolve(lookups);
                  show(
                    {
                      ...previewTransaction(transaction, resolved),
                      transaction,
                      resolved,
                    },
                    false,
                  );
                } catch {
                  error.textContent =
                    "Could not verify every address. Check the tables or reopen the watchlist.";
                }
              }),
            ),
          ]
        : [],
    );
  }
  function show(preview, sample) {
    const { version, instructions, keys, unknown, warnings } = preview;
    const reopen = () => show(preview, sample);
    const flagged = instructions.flatMap((row, i) =>
      row.warning || row.unknown ? ["#" + (i + 1) + " " + row.title] : [],
    );
    const details = node("details", "sw-account");
    details.append(node("summary", "", "All accounts (" + keys.length + ")"));
    for (const k of keys) {
      details.append(
        node(
          "small",
          "",
          [
            k.signer ? "Signer" : "Non-signer",
            k.writable ? "Writable" : "Read-only",
            label(k.key),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        key(k.key),
      );
    }
    const signers = keys.filter((k) => k.signer);
    draw(
      "Transaction preview",
      form,
      [
        title(
          (sample ? "Sample · " : "") +
            version +
            " · Unsigned · " +
            instructions.length +
            (instructions.length === 1 ? " instruction" : " instructions"),
        ),
        unknown &&
          text(
            "Incomplete preview. Unrecognized instructions may move assets or change permissions.",
          ),
        (warnings || unknown) &&
          node(
            "strong",
            "sw-status",
            "Review carefully · " + flagged.join(" · "),
          ),
        text(
          "Requested actions only. Fees, account state, program side effects and final balances are unknown.",
        ),
        preview.resolved &&
          title(
            (sample ? "Sample" : "Resolved") +
              " addresses · Slot " +
              preview.resolved.slot,
          ),
        sample && !preview.resolved
          ? click(
              "Sample simulation",
              () => report(preview, example, reopen, true),
              "aw-link",
            )
          : !sample &&
            simulation &&
            click(
              "Review simulation",
              () => review(preview, reopen),
              "aw-link",
            ),
        ...signers.flatMap((k, i) => [
          title(
            (i ? "Required signer" : "Fee payer and signer") +
              (label(k.key) ? " · " + label(k.key) : ""),
          ),
          key(k.key),
        ]),
        ...instructions.map((r, i) => {
          const card = node("section", "sw-account");
          card.append(
            title(i + 1 + ". " + r.title + (r.kind ? " · " + r.kind : "")),
          );
          if (r.amount) card.append(node("div", "sw-balance", r.amount));
          if (r.swap)
            card.append(
              defi.card(r.swap),
              click(
                sample ? "Compare sample quote" : "Compare Jupiter quote",
                () => defi.quote(reopen, r.swap, sample),
                "aw-link",
              ),
            );
          if (r.warning) card.append(node("strong", "sw-status", r.warning));
          if (r.note) card.append(node("small", "", r.note));
          if (r.unknown)
            card.append(
              node(
                "strong",
                "sw-status",
                "Effects unknown. Confirm separately before signing.",
              ),
            );
          for (const [role, id] of r.fields)
            card.append(
              node("small", "", role + (label(id) ? " · " + label(id) : "")),
              key(id),
            );
          card.append(node("small", "", "Program"), key(r.program));
          return card;
        }),
        details,
        text(
          "Compare every address with your wallet. Token account addresses may differ from wallet addresses. This preview cannot verify whether a transaction is safe.",
        ),
      ],
      [click("Back to watchlist", back)],
    );
  }
  function review(preview, reopen) {
    draw(
      "Review simulation",
      reopen,
      [
        title("Solana Mainnet · " + simulation.provider),
        text(
          "One request sends the full unsigned transaction to your HatchAI host for simulation with this public RPC provider. The provider can associate all accounts and instruction data with the host IP and may keep a copy.",
        ),
        preview.resolved &&
          text(
            "Before simulation the host fetches the tables again. Changed addresses stop the simulation.",
          ),
        title("Fee payer"),
        key(preview.keys[0].key),
        text(
          preview.instructions.length +
            (preview.instructions.length === 1
              ? " instruction · "
              : " instructions · ") +
            preview.keys.length +
            " accounts",
        ),
        text(
          "The node replaces the blockhash and skips signature checks. HatchAI does not sign, broadcast, save the transaction or contact a model.",
        ),
        text(
          "Results are estimates for one finalized slot. Review permissions separately, even if balances stay unchanged.",
        ),
      ],
      [
        click("Simulate once", () =>
          panel.once(async () => {
            try {
              const result = await simulation.run(
                preview.transaction,
                preview.resolved,
              );
              report(preview, result, reopen, false);
            } catch {
              error.textContent =
                "Simulation unavailable. Check your connection or reopen the watchlist. Nothing was broadcast.";
            }
          }),
        ),
      ],
    );
  }
  function report(preview, r, reopen, sample) {
    const { keys, instructions } = preview;
    const change = (row, isToken) => {
      const address = keys[row.index].key;
      const card = node("section", "sw-account");
      const unit = isToken ? " tokens" : " SOL";
      const delta = row.delta;
      card.append(
        title(
          (row.index === 0
            ? "Fee payer"
            : isToken
              ? "Token account"
              : "Account") + (label(address) ? " · " + label(address) : ""),
        ),
        key(address),
        node(
          "div",
          "sw-balance",
          delta === undefined
            ? "Change unavailable"
            : (!delta.startsWith("-") && delta !== "0" ? "+" : "") +
                delta +
                unit,
        ),
        node(
          "small",
          "",
          (row.before ?? "Unavailable") +
            " → " +
            (row.after ?? "Unavailable") +
            unit,
        ),
      );
      if (isToken)
        card.append(key("Mint · " + row.mint), key("Owner · " + row.owner));
      return card;
    };
    const trade = instructions.length === 1 && instructions[0].swap;
    const net = !r.failed && trade && compareNet(trade, keys, r.tokens);
    const failedAt = r.instruction;
    const flags = instructions.flatMap((ix, i) =>
      ix.warning || ix.unknown ? ["#" + (i + 1) + " " + ix.title] : [],
    );
    draw(
      "Simulation result",
      reopen,
      [
        title(
          sample
            ? "Offline example · Simulated data"
            : simulation.provider + " · Finalized slot " + r.slot,
        ),
        node(
          "div",
          "sw-balance",
          r.failed ? "Simulation failed" : "Simulation succeeded",
        ),
        failedAt &&
          text(
            "Instruction " +
              failedAt +
              " failed · " +
              instructions[failedAt - 1].title,
          ),
        r.failed &&
          text(
            "No balance changes shown. A real attempt can still incur a fee.",
          ),
        flags.length > 0 &&
          node("p", "sw-status", "Review separately · " + flags.join(" · ")),
        text(
          "Estimated fee · " +
            (r.fee === undefined ? "Unavailable" : r.fee + " SOL"),
        ),
        r.compute !== undefined && text("Compute units · " + r.compute),
        net &&
          title(
            "Simulated swap vs quote · " + net.difference + " " + net.direction,
          ),
        net?.over &&
          text(
            "The account change exceeds the declared slippage tolerance. Review the swap.",
          ),
        !r.failed && title("SOL changes"),
        !r.failed &&
          text(
            r.native
              ? "Net changes include the fee. Other movements can include rent."
              : "Balance comparison unavailable.",
          ),
        ...((!r.failed && r.native) || []).map((row) => change(row, false)),
        !r.failed && title("Token changes"),
        !r.failed &&
          text(
            !r.tokens
              ? "Token balance comparison unavailable."
              : !r.tokens.length
                ? "No token balance changes reported."
                : "Amounts use mint decimals. Display multipliers and accrued interest may differ.",
          ),
        ...((!r.failed && r.tokens) || []).map((row) => change(row, true)),
        text(
          "Nothing was broadcast. Simulation cannot verify safety, signatures or future results.",
        ),
      ],
      [click("Back to preview", reopen)],
    );
  }
  form();
}

// Offline illustration for the built-in transfer and delegate example only.
const example = {
  failed: false,
  fee: "0.000005",
  native: [
    { index: 0, before: "1", after: "0.749995", delta: "-0.250005" },
    { index: 1, before: "0", after: "0.25", delta: "0.25" },
  ],
  tokens: [],
};
