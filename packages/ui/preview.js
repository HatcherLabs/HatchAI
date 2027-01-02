import { previewTransaction } from "./transaction.js";

// Synthetic transfer followed by a maximum delegate allowance.
export const sampleTransaction =
  "AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAMGAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcCBAIAAQwCAAAAgLLmDgAAAAAFAwIDAAkE//////////8=";

export function previewPage(panel, watchlist, back) {
  const { draw, click, node, text, error } = panel;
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
        result = previewTransaction(sample ? sampleTransaction : input.value);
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
          "HatchAI reads the instructions here. Nothing is saved, uploaded, signed or sent to a wallet.",
        ),
        click("Try sample transaction", () => run(true), "aw-link"),
      ],
      [click("Read instructions", () => run(false))],
    );
  }
  function show({ version, instructions, keys, unknown, warnings }, sample) {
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
  form();
}
