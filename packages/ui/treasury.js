export function treasury(panel, data, run, load, paused, notifications) {
  const { node, click, draw, text, error, modal } = panel;
  const { accounts, monitor: m } = data;
  const link = (name, fn) => click(name, fn, "aw-link");
  const clock = (at) =>
    new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  function setup() {
    const inputs = [];
    function field(label, initial, type = "time") {
      const line = node("label", "aw-label", label);
      const input = node("input", "aw-field");
      input.type = type;
      input.value = initial;
      if (type === "text") {
        input.inputMode = "decimal";
        input.placeholder = "Optional minimum in SOL";
        input.maxLength = 21;
      }
      line.append(input);
      inputs.push(input);
      return line;
    }
    const fields = accounts.map((a) =>
      field(a.label + " · Minimum SOL", "", "text"),
    );
    const times = [
      field("Daily report · UTC", "09:00"),
      field("Quiet from · UTC", "22:00"),
      field("Quiet until · UTC", "08:00"),
    ];
    const activity = node("label", "aw-label", "Track transactions");
    const selection = node("select", "aw-field");
    selection.append(new Option("Off · balances only", ""));
    for (const a of accounts)
      selection.append(
        new Option(a.label + " · " + a.address.slice(-6), a.address),
      );
    activity.append(selection);
    const tokenLabel = node("label", "aw-label", "Track token portfolio");
    const owner = selection.cloneNode(true);
    owner.options[0].text = "Off · no token reads";
    tokenLabel.append(owner);
    const percentage = field("Flag token changes from · %", "10", "text");
    const percent = inputs.pop();
    percent.placeholder = "1 to 100";
    percent.inputMode = "numeric";
    percentage.hidden = true;
    owner.onchange = () => {
      percentage.hidden = !owner.value;
    };
    const threshold = field("Flag movements from · SOL", "1", "text");
    const floor = inputs.pop();
    floor.placeholder = "Required for activity";
    threshold.hidden = true;
    selection.onchange = () => {
      threshold.hidden = !selection.value;
    };
    function edit() {
      draw(
        "Treasury monitoring",
        load,
        [
          text(
            "Check every 5 minutes while the host runs. Leave a minimum blank for reporting only.",
          ),
          ...fields,
          tokenLabel,
          percentage,
          activity,
          threshold,
          ...times,
          text(
            "Quiet hours delay notifications only. Set both times equal to allow alerts all day.",
          ),
        ],
        [click("Review schedule", review)],
      );
    }
    function review() {
      const values = inputs.map((i) => i.value.trim());
      const [reportAt, quietFrom, quietUntil] = values.slice(fields.length);
      const minimums = values.slice(0, fields.length);
      const activityAddress = selection.value;
      const activityThreshold = floor.value.trim();
      const tracked = accounts.find((a) => a.address === activityAddress);
      const tokenOwner = owner.value,
        tokenPercent = Number(percent.value);
      if (tokenOwner && !/^([1-9]\d?|100)$/.test(percent.value.trim())) {
        error.textContent = "Enter a whole percentage from 1 to 100.";
        percent.focus();
        return;
      }
      if (tracked && !activityThreshold) {
        error.textContent = "Enter a positive activity threshold.";
        floor.focus();
        return;
      }
      const invalid = (
        tracked ? [...minimums, activityThreshold] : minimums
      ).findIndex(
        (v) =>
          v &&
          (!/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(v) ||
            Number(v) <= 0 ||
            BigInt(v.split(".")[0]) * 1000000000n +
              BigInt((v.split(".")[1] || "").padEnd(9, "0")) >
              18446744073709551615n),
      );
      if (invalid >= 0) {
        error.textContent =
          "Use a positive SOL amount with up to 9 decimal places, or leave it blank.";
        (invalid === minimums.length ? floor : inputs[invalid]).focus();
        return;
      }
      if (!reportAt || !quietFrom || !quietUntil) {
        error.textContent = "Set all three UTC times.";
        return;
      }
      draw(
        "Review schedule",
        edit,
        [
          node("strong", "sw-source", data.network + " · " + data.provider),
          text(
            "The host will send these public addresses together now and every 5 minutes until stopped, including after restarts. The provider can associate them with the host IP. No labels, signing or model calls.",
          ),
          tokenOwner &&
            text(
              "Also request finalized SPL Token and Token-2022 accounts. Flag changes from a positive balance of " +
                tokenPercent +
                "% or more and mints no longer listed. Save the portfolio and up to 20 changes. Check up to three recent transactions for each of two flagged token accounts. The provider sees those accounts and signatures. The first reading is silent.",
            ),
          tracked &&
            text(
              "Also request finalized signatures and up to five transactions per check for " +
                tracked.label +
                ". Save up to 20 results for linked devices. Flag failures and movements of at least " +
                activityThreshold +
                " SOL before fees. The first scan sets a baseline without alerts. Busy accounts can have gaps.",
            ),
          ...accounts.map((a, i) => {
            const box = node("div", "sw-account");
            box.append(
              node("strong", "", a.label),
              node("small", "sw-address", a.address),
              text(
                minimums[i]
                  ? "Alert below " + minimums[i] + " SOL"
                  : "Balance report only",
              ),
            );
            if (a.address === tokenOwner)
              box.append(
                node("strong", "", "Track tokens · " + tokenPercent + "%"),
              );
            if (tracked === a)
              box.append(
                node(
                  "strong",
                  "",
                  "Track activity · " + activityThreshold + " SOL",
                ),
              );
            return box;
          }),
          text(
            "Daily report at " +
              reportAt +
              " UTC. " +
              (quietFrom === quietUntil
                ? "No quiet hours."
                : "Quiet from " + quietFrom + " to " + quietUntil + " UTC."),
          ),
          text(
            "All devices linked to this agent can see reports and stop monitoring. Android notifications require separate approval.",
          ),
        ],
        [
          click("Start monitoring", () =>
            run("start", {
              revision: data.revision,
              provider: data.provider,
              addresses: accounts.map((a) => a.address),
              reportAt,
              quietFrom,
              quietUntil,
              minimums,
              ...(tokenOwner ? { tokenOwner, tokenPercent } : {}),
              ...(tracked ? { activityAddress, activityThreshold } : {}),
            }),
          ),
        ],
      );
    }
    edit();
  }
  if (!m) return paused ? [] : [link("Set up monitoring", setup)];
  function report() {
    const r = m.report;
    draw(
      "Daily treasury report",
      load,
      [
        node("strong", "sw-source", data.network + " · " + data.provider),
        text(
          clock(r.at) +
            (r.slot === undefined ? "" : " · Finalized slot " + r.slot),
        ),
        text(
          "Snapshot at report time. Changes compare consecutive daily reports.",
        ),
        ...r.rows.map((row, i) => {
          const box = node("div", "sw-account");
          box.append(
            node("strong", "", accounts[i].label),
            node("small", "sw-address", accounts[i].address),
            node(
              "div",
              "sw-balance",
              row.sol === undefined
                ? row.status === "missing"
                  ? "Account not found"
                  : "Unavailable"
                : row.sol + " SOL",
            ),
          );
          if (row.low) box.append(node("strong", "", "Below minimum"));
          if (row.change !== undefined)
            box.append(
              node(
                "small",
                "sw-change",
                (Number(row.change) > 0 ? "+" : "") +
                  row.change +
                  " SOL since previous report",
              ),
            );
          return box;
        }),
      ],
      [click("Back to watchlist", load)],
    );
    modal.querySelector(".aw-content").dataset.treasuryView = "";
  }
  function stop() {
    draw(
      "Stop monitoring",
      load,
      [
        text(
          "Stop scheduled reads and clear thresholds, reports, tracked tokens, market checks, activity and treasury notifications for all linked devices? Saved addresses and latest SOL readings stay available.",
        ),
      ],
      [click("Confirm stop", () => run("stop", { id: m.id }))],
    );
  }
  const status = node("section", "sw-account");
  status.append(
    node(
      "strong",
      "",
      paused ? "Monitoring paused" : "Monitoring · Every 5 minutes",
    ),
    node(
      "small",
      "",
      "Daily report at " +
        m.reportAt +
        " UTC" +
        (m.quietFrom === m.quietUntil
          ? ""
          : " · Quiet " + m.quietFrom + "–" + m.quietUntil + " UTC"),
    ),
  );
  if (!paused)
    status.append(
      node(
        "small",
        "",
        m.next <= data.now ? "Check due" : "Next check around " + clock(m.next),
      ),
    );
  if (m.tokens)
    status.append(
      node(
        "small",
        "",
        m.tokens.sections.some((s) => s.unavailable)
          ? "Token data incomplete · Check saved results"
          : "Tracking tokens · " +
              accounts.find((a) => a.address === m.tokens.owner).label +
              " · " +
              m.tokens.percent +
              "%",
      ),
    );
  if (m.market)
    status.append(
      node("small", "", "Market checks · " + m.market.percent + "% threshold"),
    );
  if (m.activity)
    status.append(
      node(
        "small",
        "",
        m.activity.unavailable
          ? "Activity unavailable · Check saved results"
          : "Tracking activity · " +
              accounts.find((a) => a.address === m.activity.address).label,
      ),
    );
  if (m.report) status.append(link("Daily treasury report", report));
  if (notifications)
    status.append(
      link("Android alerts", () => {
        modal.close();
        return notifications();
      }),
    );
  status.append(link("Stop monitoring", stop));
  return [status, link("Reload saved readings", load)];
}
