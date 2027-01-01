// Shared by the Windows app and the linked Personal Server clients.
export function tokenPages(panel, api, load, paused, time, market) {
  const { node, draw, click, text, once, error } = panel;
  const link = (name, fn) => click(name, fn, "aw-link");
  const key = (value) => node("div", "sw-address", value);
  const caption = (value) => node("strong", "sw-source", value);
  const back = () => click("Back to watchlist", load);
  function request(data, owner, params, show) {
    return once(async () => {
      try {
        const result = await api("solanaWatch", {
          revision: data.revision,
          provider: data.provider,
          address: owner,
          ...params,
        });
        show(result);
      } catch {
        error.textContent =
          "Could not verify this account. Reopen the watchlist and check the portfolio again.";
      }
    });
  }
  function review(data, a) {
    draw(
      "Review tokens",
      load,
      [
        caption(a.label + " · " + data.provider),
        key(a.address),
        text(
          "Request finalized SPL Token and Token-2022 accounts for this owner once. The provider can associate the address with your host IP.",
        ),
        text("This view is temporary. No history, model calls or signing."),
      ],
      [
        click("Check tokens once", () =>
          request(data, a.address, { action: "tokens" }, (result) =>
            show(result, result.tokens),
          ),
        ),
      ],
    );
  }
  function transfers(history) {
    const list = history.matches.map((t) => {
      const line = node("section", "sw-account");
      line.append(
        caption(
          t.internal
            ? "Between own accounts"
            : t.incoming
              ? "Received"
              : "Sent",
        ),
        node("div", "sw-balance", t.quantity + " tokens"),
        node(
          "small",
          "",
          (t.at === undefined ? "" : time(t.at) + " · ") + "Slot " + t.slot,
        ),
        key("Peer token account · " + t.peer),
        key("Signature · " + t.signature),
      );
      if (t.difference !== "0")
        line.append(
          node(
            "small",
            "",
            "Debit exceeded credit by " + t.difference + " tokens.",
          ),
        );
      return line;
    });
    if (history.partial)
      list.push(
        text(
          "Some transactions could not be inspected. Coverage is incomplete.",
        ),
      );
    if (!history.matches.length)
      list.push(
        text("No direct transfer verified in the inspected transactions."),
      );
    return list;
  }
  function show(data, p) {
    const name = data.accounts.find((a) => a.address === p.owner).label;
    const reopen = () => show(data, p);
    function inspect(section, holding, a) {
      draw(
        "Review token transfers",
        reopen,
        [
          caption(section.program + " · " + data.provider),
          key("Owner · " + p.owner),
          key("Mint · " + holding.mint),
          key("Token account · " + a.address),
          text(
            "Recheck ownership and inspect up to three recent finalized transactions once. The provider sees the owner, token account and transaction signatures. Results stay in this view.",
          ),
        ],
        [
          click("Inspect transfers once", () =>
            request(
              data,
              p.owner,
              {
                action: "transfers",
                program: section.program,
                mint: holding.mint,
                account: a.address,
              },
              (result) =>
                draw(
                  "Token transfers",
                  reopen,
                  [
                    caption(section.program),
                    key("Mint · " + holding.mint),
                    key("Token account · " + a.address),
                    ...transfers(result.transfers),
                    text(
                      "Only direct transfers with matching balances are shown. Swaps and complex transactions can be absent.",
                    ),
                  ],
                  [click("Back to portfolio", reopen)],
                ),
            ),
          ),
        ],
      );
    }
    function changes() {
      draw(
        "Token changes",
        reopen,
        [
          caption(name + " · " + data.provider),
          key(p.owner),
          text(
            "Up to 20 changes since tracking started. A change alone cannot establish its cause.",
          ),
          ...p.changes.map((c) => {
            const box = node("section", "sw-account");
            box.append(
              caption(c.program + (c.flagged ? " · Review" : "")),
              key("Mint · " + c.mint),
              node(
                "div",
                "sw-balance",
                c.delta === undefined
                  ? "No longer listed"
                  : (c.delta.startsWith("-") ? "" : "+") + c.delta + " tokens",
              ),
              node(
                "small",
                "",
                c.amount === undefined
                  ? "Previously " + c.previous
                  : c.previous + " → " + c.amount,
              ),
              node("small", "", time(c.at) + " · Slot " + c.slot),
            );
            if (c.history) {
              box.append(
                node("strong", "", "Direct transfers in this interval"),
                key(c.history.account),
                ...transfers(c.history),
                node(
                  "small",
                  "",
                  "These transfers may explain only part of the change.",
                ),
              );
            }
            return box;
          }),
        ],
        [click("Back to portfolio", reopen)],
      );
    }
    const sections = p.sections.flatMap((s) => {
      const out = [caption(s.program)];
      if (s.unavailable)
        out.push(
          text(
            s.checked === undefined
              ? "No verified reading. The provider may be unavailable or the portfolio too large."
              : "Could not verify the latest reading. Showing last known balances.",
          ),
        );
      if (s.checked !== undefined)
        out.push(node("small", "", time(s.checked) + " · Slot " + s.slot));
      if (s.holdings?.length === 0)
        out.push(text("No token accounts returned."));
      for (const h of s.holdings ?? []) {
        const item = node("section", "sw-account");
        item.append(
          key("Mint · " + h.mint),
          node("div", "sw-balance", h.amount + " tokens"),
          node(
            "small",
            "",
            h.accounts.length +
              " token account" +
              (h.accounts.length === 1 ? "" : "s") +
              " · " +
              h.decimals +
              " decimals",
          ),
        );
        for (const a of h.accounts) {
          item.append(
            key(a.address),
            node("small", "", a.quantity + (a.frozen ? " · Frozen" : "")),
          );
          if (!paused && !s.unavailable && !data.sample)
            item.append(link("Review transfers", () => inspect(s, h, a)));
        }
        out.push(item);
      }
      return out;
    });
    draw(
      "Token portfolio",
      load,
      [
        caption(name + " · " + data.provider),
        key(p.owner),
        !data.sample &&
          !paused &&
          link("Review market & risk", () => market.choose(data, p, reopen)),
        p.percent &&
          text(
            "Flag changes of " +
              p.percent +
              "% or more from the previous positive balance.",
          ),
        p.percent &&
          (p.changes.length
            ? link("Token changes (" + p.changes.length + ")", changes)
            : text("No changes recorded yet.")),
        ...sections,
        text(
          "Quantities use mint decimals. Frozen funds, extensions and transfer fees can affect availability. Verify the mint before relying on a balance.",
        ),
      ],
      [back()],
    );
  }
  return { review, show };
}
