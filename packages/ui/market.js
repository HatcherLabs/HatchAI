const source = "api.dexscreener.com";
const wrapped = "So11111111111111111111111111111111111111112";
const dollars = (value) =>
  value === undefined
    ? "Unavailable"
    : value === "<0.01"
      ? "< $0.01"
      : "$" + value;

export function marketPages(panel, api, load, time) {
  const { node, draw, click, text, once, error, modal } = panel;
  const label = (v) => node("strong", "sw-source", v);
  const key = (v) => node("div", "sw-address", v);
  const link = (name, fn) => click(name, fn, "aw-link");
  const small = (v) => node("small", "", v);
  const balance = (v) => node("div", "sw-balance", v);
  function execute(params, done) {
    return once(async () => {
      try {
        await done(await api("solanaWatch", params));
      } catch {
        error.textContent =
          "Could not confirm market settings. Reopen the watchlist and check the selected assets.";
      }
    });
  }
  function choose(data, p, back) {
    const canTrack = !!p.percent && !data.monitor?.market;
    const items = p.sections.flatMap((s) =>
      s.unavailable
        ? []
        : (s.holdings ?? [])
            .filter((h) => h.amount !== "0")
            .map((h) => {
              const line = node("label", "aw-toggle"),
                box = node("input"),
                words = node("span", "aw-words");
              box.type = "checkbox";
              box.setAttribute("aria-label", "Include " + h.mint);
              words.append(
                node("strong", "", h.amount + " · " + s.program),
                key(h.mint),
              );
              line.append(box, words);
              return { line, box, mint: h.mint };
            }),
    );
    const edit = () =>
      draw(
        "Choose market assets",
        back,
        [
          label("Native SOL included"),
          key("Owner · " + p.owner),
          text(
            "Select up to five positive holdings. Only selected mints will be checked. New holdings require another review.",
          ),
          ...items.map((i) => i.line),
          !canTrack &&
            !data.monitor?.market &&
            text(
              "To receive alerts, enable token portfolio tracking and open View tracked tokens.",
            ),
        ],
        [click("Review sources", review)],
      );
    function review() {
      const mints = items.filter((i) => i.box.checked).map((i) => i.mint);
      if (mints.length > 5) {
        error.textContent = "Select at most five token mints.";
        return;
      }
      const threshold = node(
        "label",
        "aw-label",
        "Price move or liquidity drop · %",
      );
      const amount = node("input", "aw-field");
      amount.inputMode = "numeric";
      amount.value = "20";
      threshold.append(amount);
      function accept(ongoing) {
        if (ongoing && !/^([1-9]\d?|100)$/.test(amount.value.trim())) {
          error.textContent = "Enter a whole percentage from 1 to 100.";
          return;
        }
        return execute(
          {
            action: ongoing ? "startMarket" : "market",
            address: p.owner,
            source,
            provider: data.provider,
            revision: data.revision,
            mints,
            percent: ongoing ? Number(amount.value) : 20,
            ...(ongoing ? { id: data.monitor.id } : {}),
          },
          (r) => show(r, ongoing ? r.monitor.market : r.market, ongoing),
        );
      }
      draw(
        "Review sources",
        edit,
        [
          label(data.provider),
          key("Owner · " + p.owner),
          text(
            "Recheck balances, mint authorities and largest accounts through Solana RPC.",
          ),
          label(source),
          text(
            "DEX Screener receives these public mints together and sees the host IP. No wallet address, labels or quantities are sent to it.",
          ),
          key("SOL reference · " + wrapped),
          ...mints.map(key),
          text(
            "Check once keeps results in this view. No signing or model calls.",
          ),
          canTrack && threshold,
          canTrack &&
            text(
              "Enable market checks to save results for linked devices and repeat now, on refresh and about every five minutes. Flag price moves, liquidity drops, pool or authority changes and increases in the top ten accounts’ share of at least five percentage points. The first reading is silent. Android alerts require separate approval.",
            ),
          canTrack && link("Enable market checks", () => accept(true)),
        ],
        [click("Check market once", () => accept(false))],
      );
    }
    edit();
  }
  function show(data, m, tracked = false) {
    const name = data.accounts.find((a) => a.address === m.owner)?.label;
    const reopen = () => show(data, m, tracked);
    function changes() {
      draw(
        "Market changes",
        reopen,
        [
          label(name + " · Latest 20 changes"),
          ...m.events.map((e) => {
            const card = node("section", "sw-account");
            card.append(
              small(time(e.at)),
              key(e.mint === wrapped ? "SOL reference" : e.mint),
              ...e.reasons.map((r) => node("strong", "", r)),
            );
            return card;
          }),
        ],
        [click("Back to market", reopen)],
      );
    }
    function stop() {
      draw(
        "Stop market checks",
        reopen,
        [
          text(
            "Clear market estimates, alerts and history for all linked devices? SOL and token balance monitoring will continue.",
          ),
        ],
        [
          click("Confirm stop", () =>
            execute({ action: "stopMarket", id: m.id }, () => load()),
          ),
        ],
      );
    }
    const hero = node("section", "sw-account");
    const stamp = small("");
    const update = () => {
      stamp.textContent =
        (data.sample
          ? "Simulated · "
          : Date.now() - m.at >= 300000
            ? "Older snapshot · "
            : "Checked ") + time(m.at);
    };
    update();
    if (!data.sample) {
      const timer = setTimeout(
        update,
        Math.max(0, 300000 - (Date.now() - m.at)),
      );
      modal.addEventListener("close", () => clearTimeout(timer), {
        once: true,
      });
    }
    hero.append(
      label("Estimated USD subtotal"),
      balance(dollars(m.subtotal)),
      small(
        m.priced + " of " + m.positions.length + " selected positions priced",
      ),
      stamp,
    );
    if (tracked)
      hero.append(
        small("Tracking · " + m.percent + "% threshold"),
        m.events.length
          ? link("Market changes (" + m.events.length + ")", changes)
          : small("No market changes flagged yet."),
        link("Stop market checks", stop),
      );
    draw(
      "Market & risk",
      load,
      [
        label(name + " · " + m.source),
        hero,
        text(
          "Indicative pool prices. Missing values are excluded. Frozen balances are included. Actual proceeds can differ.",
        ),
        ...m.positions.map((r) => {
          const card = node("section", "sw-account");
          card.append(
            label(r.native ? "Native SOL" : r.program),
            !r.native
              ? key("Mint · " + r.mint)
              : small("Wrapped SOL price reference"),
            balance(dollars(r.usd)),
            small(
              (r.amount ?? "Unknown balance") + " × " + dollars(r.quote?.price),
            ),
          );
          if (r.quote)
            card.append(
              small(
                "Pool liquidity · " +
                  r.quote.liquidity.toLocaleString("en-US", {
                    style: "currency",
                    currency: "USD",
                  }),
              ),
              key("Pool · " + r.quote.pool),
            );
          else card.append(small("No usable pool quote"));
          if (!r.native) {
            const md = r.mintData;
            if (md) {
              card.append(
                key("Mint authority · " + (md.mintAuthority ?? "Revoked")),
                key("Freeze authority · " + (md.freezeAuthority ?? "Revoked")),
                small("Mint slot " + md.slot),
              );
              if (md.adjusted)
                card.append(
                  small("Adjusted token display units. USD estimate excluded."),
                );
            } else card.append(small("Authority data unavailable"));
            card.append(
              r.largest
                ? node(
                    "strong",
                    "",
                    "Top " +
                      r.largest.count +
                      " accounts · " +
                      (r.largest.bps / 100).toFixed(2) +
                      "% of supply",
                  )
                : small("Concentration unavailable"),
            );
            if (r.largest)
              card.append(small("Largest accounts slot " + r.largest.slot));
          }
          return card;
        }),
        text(
          "Token accounts can include pools and custodians. One owner may control several accounts. These indicators do not cover every token permission.",
        ),
      ],
      [click("Back to watchlist", load)],
    );
  }
  return { choose, show };
}
