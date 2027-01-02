import { defiPages } from "./defi.js";
import { treasury } from "./treasury.js";
import { tokenPages } from "./tokens.js";
import { marketPages } from "./market.js";
import { previewPage } from "./preview.js";
// Shared by the local desktop app and the server-rendered Android/Windows client.
export function balances(panel, api, paused, back, notifications) {
  const { draw, click, once, text, node, error, modal } = panel;
  const time = (at) =>
    new Date(at).toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "medium",
    });
  const link = (name, fn) => click(name, fn, "aw-link");
  function run(action, args = {}) {
    return once(async () => {
      try {
        const data = await api("solanaWatch", { action, ...args });
        if (action === "activity") history(data, data.activity, false);
        else list(data);
      } catch {
        error.textContent =
          "Could not confirm the change. Check the connection and reopen the watchlist.";
      }
    });
  }
  const load = () => run("view");
  const market = marketPages(panel, api, load, time);
  const tokens = tokenPages(panel, api, load, paused, time, market);
  function history(data, activity, scheduled) {
    const { address, checked, rows, threshold } = activity;
    const label = data.accounts.find((a) => a.address === address).label;
    const important = rows.filter((r) => r.important).length;
    draw(
      "SOL activity",
      load,
      [
        node("strong", "sw-source", label + " · " + data.provider),
        node("small", "sw-address", address),
        activity.unavailable &&
          text(
            "History unavailable." + (checked ? " Showing saved results." : ""),
          ),
        checked !== undefined &&
          text("Checked " + time(checked) + " · Finalized transactions"),
        scheduled &&
          text(
            "Review movements of " +
              threshold +
              " SOL or more before fees, plus failures. " +
              important +
              " flagged in saved activity.",
          ),
        activity.gap &&
          text(
            "Some activity may be missing between checks. Only the latest five transactions are inspected each time.",
          ),
        !rows.length &&
          !activity.unavailable &&
          text("No recent transactions returned."),
        ...rows.map((r) => {
          const card = node("section", "sw-account");
          const sign =
            r.net !== undefined && r.net !== "0" && !r.net.startsWith("-")
              ? "+"
              : "";
          card.append(
            node(
              "strong",
              "sw-source",
              (r.failed
                ? "Failed"
                : r.peer
                  ? "Transfer"
                  : r.net === undefined
                    ? "Details unavailable"
                    : "Balance change") +
                (scheduled && r.important ? " · Review" : ""),
            ),
          );
          if (r.net !== undefined)
            card.append(node("div", "sw-balance", sign + r.net + " SOL net"));
          card.append(node("div", "", r.description));
          if (r.peer)
            card.append(
              node("small", "sw-address", "Counterparty · " + r.peer),
            );
          card.append(
            node(
              "small",
              "",
              (r.at === undefined ? "" : time(r.at) + " · ") + "Slot " + r.slot,
            ),
            node("small", "sw-address", r.signature),
          );
          return card;
        }),
        text(
          "Native SOL only. Net includes fees paid by this address. Account changes can also reflect rent or program activity. This is a limited history.",
        ),
      ],
      [click("Back to watchlist", load)],
    );
  }
  function reviewHistory(data, a) {
    draw(
      "Review activity",
      load,
      [
        node("strong", "sw-source", a.label + " · " + data.provider),
        node("small", "sw-address", a.address),
        text(
          "Request recent finalized signatures for this address and inspect up to five transactions once. The provider can associate the address, signatures and host IP.",
        ),
        text(
          "Results are shown here only. No signing, saved history or model calls.",
        ),
      ],
      [
        click("Check activity once", () =>
          run("activity", {
            provider: data.provider,
            revision: data.revision,
            address: a.address,
          }),
        ),
      ],
    );
  }
  function card(a, data, index) {
    const box = node("section", "sw-account");
    const amount = a.sol === undefined ? "No reading" : a.sol + " SOL";
    box.append(
      node("strong", "", a.label),
      node("small", "sw-address", a.address),
    );
    const status = node("small", "sw-status");
    status.setAttribute("role", "status");
    function stale() {
      status.textContent =
        a.status === "unavailable"
          ? "Provider unavailable"
          : a.status === "missing"
            ? "Account not found"
            : "";
      if (a.sol !== undefined)
        status.textContent +=
          (status.textContent ? " · " : "") + "Stale · last known balance";
      box.classList.add("sw-old");
      const badge = box.querySelector(".sw-minimum");
      if (badge)
        badge.textContent =
          "Minimum · " + data.monitor.minimums[index] + " SOL";
    }
    if (a.stale || ["missing", "unavailable"].includes(a.status)) stale();
    else if (a.status === "saved")
      status.textContent = "Saved · no network request yet";
    else if (!data.sample) {
      const timer = setTimeout(stale, Math.max(0, a.expires - data.now));
      modal.addEventListener("close", () => clearTimeout(timer), {
        once: true,
      });
    }
    box.append(status, node("div", "sw-balance", amount));
    if (a.change !== undefined) {
      const sign = a.change === "0" || a.change.startsWith("-") ? "" : "+";
      box.append(
        node(
          "small",
          "sw-change",
          sign + a.change + " SOL since " + time(a.since),
        ),
      );
    }
    if (a.checked !== undefined)
      box.append(node("small", "", time(a.checked) + " · Slot " + a.slot));
    const min = data.monitor?.minimums[index];
    if (min)
      box.append(
        node(
          "strong",
          "sw-minimum",
          (data.monitor.low[index] && !a.stale
            ? "Below minimum · "
            : "Minimum · ") +
            min +
            " SOL",
        ),
      );
    if (data.sample && data.activity?.address === a.address)
      box.append(
        link("Sample activity", () => history(data, data.activity, false)),
      );
    if (data.sample && data.tokens?.owner === a.address)
      box.append(link("Sample tokens", () => tokens.show(data, data.tokens)));
    if (!data.sample && !paused)
      box.append(link("Review tokens", () => tokens.review(data, a)));
    if (!data.sample && !paused)
      box.append(link("Review activity", () => reviewHistory(data, a)));
    if (!data.sample && !data.monitor) {
      const remove = link("Remove", () =>
        draw(
          "Remove account",
          load,
          [
            text(
              "Remove " +
                a.label +
                " and its readings from this agent on all linked devices?",
            ),
            node("p", "sw-address", a.address),
            text("The on-chain account is unaffected."),
          ],
          [
            click("Remove account", () =>
              run("remove", { revision: data.revision, address: a.address }),
            ),
          ],
        ),
      );
      remove.setAttribute("aria-label", "Remove " + a.label);
      box.append(remove);
    }
    return box;
  }
  function list(data) {
    const { accounts, network, provider, limit, sample } = data;
    const add = () => form(data);
    draw(
      sample ? "Sample treasury" : "SOL watchlist",
      sample ? load : back,
      [
        node(
          "strong",
          "sw-source",
          sample
            ? "Offline example · Simulated data"
            : network + " · " + provider,
        ),
        sample
          ? text(
              "Two simulated checks, one day apart. No RPC calls or saved accounts.",
            )
          : !accounts.length
            ? text(
                "No accounts connected. Save up to " +
                  limit +
                  " public addresses, then choose when to check their native SOL balances.",
              )
            : data.monitor
              ? null
              : text(
                  "Check SOL balances or review tokens and recent transactions for one account.",
                ),
        !sample &&
          paused &&
          text("Paused. Resume this agent to add or refresh accounts."),
        !sample &&
          data.attempt &&
          accounts.some((a) => ["missing", "unavailable"].includes(a.status)) &&
          text("Last attempt · " + time(data.attempt)),
        !sample &&
          link("Preview transaction", () =>
            previewPage(
              panel,
              accounts,
              () => list(data),
              paused
                ? undefined
                : {
                    provider: data.provider,
                    async resolve(lookups) {
                      const { resolved } = await api("solanaWatch", {
                        action: "resolveTables",
                        revision: data.revision,
                        provider: data.provider,
                        lookups,
                      });
                      return resolved;
                    },
                    async run(transaction, resolved) {
                      const { simulation } = await api("solanaWatch", {
                        action: "simulate",
                        revision: data.revision,
                        provider: data.provider,
                        transaction,
                        ...(resolved ? { resolved } : {}),
                      });
                      return simulation;
                    },
                  },
            ),
          ),
        !sample &&
          !paused &&
          link("Live Jupiter quote", () =>
            defiPages(panel).live(() => list(data), api, data.revision),
          ),
        ...(!sample && accounts.length
          ? treasury(panel, data, run, load, paused, notifications)
          : []),
        sample &&
          data.market &&
          link("Sample market & risk", () => market.show(data, data.market)),
        data.monitor?.market &&
          link("View market & risk", () =>
            market.show(data, data.monitor.market, true),
          ),
        data.monitor?.tokens &&
          link("View tracked tokens", () =>
            tokens.show(data, data.monitor.tokens),
          ),
        data.monitor?.activity &&
          link("View tracked activity", () =>
            history(data, data.monitor.activity, true),
          ),
        ...accounts.map((a, i) => card(a, data, i)),
        !sample &&
          accounts.length > 0 &&
          !data.monitor &&
          accounts.length < limit &&
          !paused &&
          link("Add account", add),
        !sample && link("Try offline example", () => run("example")),
      ],
      sample
        ? [click("Back to watchlist", load)]
        : paused
          ? []
          : accounts.length
            ? [click("Review refresh", () => review(data))]
            : [click("Add account", add)],
    );
    if (!sample && modal.open) {
      const area = modal.querySelector(".aw-content");
      area.dataset.treasuryView = "";
      if (data.monitor) {
        // Update the visible list from the journal only. Never refresh a form
        // or query the provider from a client timer.
        const reload = async () => {
          if (!area.isConnected || !modal.open) return;
          if (!document.hidden && !modal.hasAttribute("aria-busy")) {
            try {
              const saved = await api("solanaWatch", { action: "view" });
              if (!area.isConnected || !modal.open) return;
              if (
                !modal.hasAttribute("aria-busy") &&
                saved.revision !== data.revision
              ) {
                const scroll = area.scrollTop;
                list(saved);
                modal.querySelector(".aw-content").scrollTop = scroll;
                return;
              }
            } catch {
              /* Keep the timed stale marker until the host is reachable. */
            }
          }
          setTimeout(reload, 30000);
        };
        setTimeout(reload, 30000);
      }
    }
  }
  function form(data) {
    function field(name, max, placeholder) {
      const label = node("label", "aw-label", name);
      const input = node("input", "aw-field");
      input.maxLength = max;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.autocapitalize = "off";
      input.placeholder = placeholder;
      label.append(input);
      return { label, input };
    }
    const name = field("Account label", 32, "Treasury");
    const account = field("Public address", 96, "Solana mainnet address");
    draw(
      "Add account",
      load,
      [
        text(
          "Use a public address only. Never enter private keys or recovery phrases.",
        ),
        name.label,
        account.label,
        text(
          "Saved in this agent’s journal and backups, visible to linked devices. Saving sends nothing to Solana or a model.",
        ),
      ],
      [
        click("Save account", () => {
          const address = account.input.value.trim(),
            label = name.input.value.trim();
          if (!label || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
            error.textContent = "Enter a label and a valid public address.";
            return;
          }
          if (data.accounts.some((a) => a.address === address)) {
            error.textContent = "This address is already saved.";
            return;
          }
          return once(async () => {
            try {
              list(
                await api("solanaWatch", {
                  action: "add",
                  revision: data.revision,
                  label,
                  address,
                }),
              );
            } catch {
              error.textContent =
                "Check the public address. If the list changed, reopen it before trying again.";
            }
          });
        }),
      ],
    );
  }
  function review(data) {
    draw(
      "Review refresh",
      load,
      [
        node("strong", "sw-source", data.network + " · " + data.provider),
        text(
          "The public RPC provider sees your host’s IP and can associate these addresses. We exclude labels and prior readings.",
        ),
        ...data.accounts.map((a) => node("p", "sw-address", a.address)),
        data.monitor?.market &&
          text(
            "Also update market data. Approved mint addresses are sent to DEX Screener.",
          ),
        data.monitor?.tokens &&
          text(
            "Also refresh SPL Token and Token-2022 holdings for the tracked owner. Flagged changes can send token account addresses and signatures to the provider.",
          ),
        text(
          data.monitor?.activity
            ? "Refresh balances and tracked activity now. The provider also receives transaction signatures for the tracked account."
            : "One read of finalized SOL balances. No signing or model calls.",
        ),
      ],
      [
        click("Refresh once", () =>
          run("refresh", {
            revision: data.revision,
            provider: data.provider,
            addresses: data.accounts.map((a) => a.address),
          }),
        ),
      ],
    );
  }
  return load();
}
