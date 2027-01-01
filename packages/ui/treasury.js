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
    function edit() {
      draw(
        "Treasury monitoring",
        load,
        [
          text(
            "Check every 5 minutes while the host runs. Leave a minimum blank for reporting only.",
          ),
          ...fields,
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
      const invalid = minimums.findIndex(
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
        inputs[invalid].focus();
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
          ...accounts.map((a, i) => {
            const box = node("div", "sw-account");
            box.append(
              node("strong", "", a.label),
              node("small", "sw-address", a.address),
              text(
                minimums[i]
                  ? "Alert below " + minimums[i] + " SOL"
                  : "Report only",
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
          "Stop scheduled reads and clear the thresholds, report and treasury notifications for all linked devices? Saved accounts and latest readings stay available.",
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
