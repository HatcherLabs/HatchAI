import { treasury } from "./treasury.js";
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
        list(data);
      } catch {
        error.textContent =
          "Could not confirm the change. Check the connection and reopen the watchlist.";
      }
    });
  }
  const load = () => run("view");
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
                  "Manual snapshots · Native SOL only. Token balances and transaction history are excluded.",
                ),
        !sample &&
          paused &&
          text("Paused. Resume this agent to add or refresh accounts."),
        !sample &&
          data.attempt &&
          accounts.some((a) => ["missing", "unavailable"].includes(a.status)) &&
          text("Last attempt · " + time(data.attempt)),
        ...(!sample && accounts.length
          ? treasury(panel, data, run, load, paused, notifications)
          : []),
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
        text(
          "One read of finalized SOL balances. No signing, background checks or model calls.",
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
