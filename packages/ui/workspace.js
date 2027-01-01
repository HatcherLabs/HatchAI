import { balances } from "./solana.js";
import { openPanel, moduleChoices } from "./agents.js";

// Only reviewed contributions can render a screen or invoke a client action.
// A profile supplies module IDs and data, never markup or callback names.
const count = (n, label, plural = label + "s") =>
  n + " " + (n === 1 ? label : plural);
function sourceWidget(calendar) {
  const name = calendar ? "Calendar" : "Mail";
  const relevant = (s) =>
    (s.sources || []).filter((f) => (f.kind === "calendar") === calendar);
  return {
    name,
    skill: calendar ? "agenda" : "inbox",
    actions: [calendar ? "events" : "messages", "skill", "sources"],
    description: calendar
      ? "Review events and reminders."
      : "Review unread messages and suggested replies.",
    summary: (s) =>
      !s.sources
        ? "Connect a Personal Server"
        : s.connectionError
          ? "Check host setup"
          : !relevant(s).length
            ? "Set up on host"
            : !relevant(s).some((f) => f.enabled)
              ? "Disconnected"
              : relevant(s).some((f) => f.enabled && f.failed)
                ? "Check connection"
                : count(
                    relevant(s)
                      .filter((f) => f.enabled)
                      .flatMap((f) => f.items).length,
                    calendar ? "event" : "message",
                  ),
    lines: (s) =>
      relevant(s).map(
        (f) =>
          f.name +
          " · " +
          (!f.enabled
            ? "Off"
            : f.failed
              ? "Read failed"
              : !f.checked
                ? "Checking…"
                : count(f.items.length, "item")),
      ),
    empty: "Use a connected client and configure this source on the host.",
  };
}
const confirmed = (s) =>
  s.memory.filter((m) => m.state === "confirmed" && m.key?.startsWith("note."));
const notes = (s) =>
  count(confirmed(s).length, "confirmed note") +
  (s.memoryPage?.next || s.memoryPage?.before ? " on this page" : "");
const activeTasks = (s) =>
  s.tasks.filter((t) => ["ready", "waiting", "blocked"].includes(t.state));
const reviews = (s) =>
  s.actions.filter((a) => ["pending", "approved"].includes(a.state));
const feeds = (s) => (s.sources || []).filter((f) => f.enabled);
const attention = (s) =>
  feeds(s).flatMap((f) => f.items.filter((i) => i.alert));
const sources = (s) =>
  feeds(s).length
    ? count(attention(s).length, "item") + " to review"
    : "No active sources";
const projects = (s) => s.responsibilities.filter((r) => r.state === "active");
const research = (name, skill, description, guide, form) => ({
  form,
  name,
  skill,
  description,
  summary: notes,
  lines: () => guide,
  actions: ["skill", "memory"],
});
const contributions = {
  media: research(
    "Storyboard studio",
    "storyboard",
    "Build a shot list from a saved creative brief.",
    [
      "Save the audience, duration and goal in Memory.",
      "Select the brief and review what the model will see.",
      "Draft the sequence, camera moves and sound cues.",
    ],
    ["New creative brief", "Audience", "Duration", "Story and goal"],
  ),
  solana: {
    ...research(
      "Solana treasury",
      "solana-activity",
        "Review SOL and token portfolios, inspect transactions or compare notes.",
      [
        "Save public transaction records with dates and amounts.",
        "Select the records to compare. Leave out keys and seed phrases.",
        "The skill only sees selected notes. Wallet readings stay separate.",
      ],
      [
        "Add public record",
        "Date",
        "Asset and amount",
        "Public activity and fee",
      ],
    ),
    icon: "crypto.solana",
    summary: () => "SOL and tokens · Read-only",
  },
  developer: research(
    "Test planner",
    "test-plan",
    "Turn requirements into reproducible cases.",
    [
      "Save requirements and expected behavior in Memory.",
      "Choose the notes that define the change.",
      "Review inputs, edge cases and missing coverage. Tests run separately.",
    ],
    ["Add test case", "Feature", "Test input", "Expected behavior"],
  ),
  briefing: {
    name: "Daily overview",
    description: "Plan from confirmed notes and enabled sources.",
    summary: (s) => (feeds(s).length ? sources(s) : "Plan from saved notes"),
    lines: (s) =>
      feeds(s).map(
        (f) =>
          f.name +
          " · " +
          (f.failed ? "Check connection" : count(f.items.length, "item")),
      ),
    empty: "Choose saved notes to plan your day.",
    skill: "brief",
    actions: ["briefing", "skill"],
  },
  calendar: sourceWidget(true),
  mail: sourceWidget(false),
  personal: {
    name: "Daily overview",
    description: "Review your agenda and messages.",
    summary: (s) => (s.sources ? sources(s) : "Plan from saved notes"),
    lines: (s) =>
      feeds(s).map(
        (f) =>
          f.name +
          " · " +
          (f.failed ? "Check connection" : count(f.items.length, "item")),
      ),
    empty: "No accounts connected here. Use saved notes to plan your day.",
    skill: "brief",
    actions: ["briefing", "skill", "sources"],
  },
  tasks: {
    name: "Task queue",
    description: "Follow your plans and resume unfinished work.",
    summary: (s) => count(activeTasks(s).length, "open task"),
    lines: (s) => s.tasks.map((t) => t.goal + " · " + t.state),
    empty: "No tasks yet. Start a plan from chat.",
    actions: ["tasks"],
  },
  tools: {
    name: "Action review",
    description: "Check proposed actions before they run.",
    summary: (s) => count(reviews(s).length, "action") + " to review",
    lines: (s) => reviews(s).map((a) => a.destination + " · " + a.state),
    empty: "No pending or approved actions.",
    actions: ["approvals"],
  },
  issues: {
    name: "Issue triage",
    icon: "issues",
    description: "Track responsibilities created from issue reports.",
    summary: (s) =>
      count(
        projects(s).length,
        "active responsibility",
        "active responsibilities",
      ),
    lines: (s) =>
      s.responsibilities.map((r) => r.contract.goal + " · " + r.state),
    empty: "No responsibilities yet. Import an issue batch with the host CLI.",
    actions: ["activity"],
  },
  mcp: {
    name: "MCP tools",
    icon: "link",
    description: "Review the tools configured for this agent.",
    summary: (s) => (s.server ? "Connector permissions" : "Host configuration"),
    lines: () => [],
    empty:
      "Adding this module grants no access. The host supplies connectors and you approve each read.",
    actions: ["mcp"],
  },
  memory: {
    name: "Memory",
    summary: notes,
    description: "Review what this agent remembers.",
    lines: (s) => s.memory.map((m) => m.key + " · " + m.state),
    empty: "Save a note to use in a skill.",
    actions: ["memory"],
  },
  skills: {
    name: "Skills",
    icon: "custom",
    summary: (s) => count(s.skills.length, "available skill"),
    description: "Run a reviewed skill using selected sources.",
    lines: (s) => s.skills.map((x) => x.name),
    actions: ["skills"],
  },
};
export function widgets(state) {
  const active = new Set(state.agent.modules.map((m) => m.id));
  return Object.entries(contributions)
    .filter(([id]) => active.has(id) || id === "memory" || id === "skills")
    .map(([id, c]) => ({ id, icon: id, ...c }));
}
const preference = (s) => "hatch.workspace." + s.agent.id;
function hidden(s) {
  try {
    const values = JSON.parse(localStorage.getItem(preference(s)));
    return new Set(Array.isArray(values) ? values : []);
  } catch {
    return new Set();
  }
}
export function shortcuts(state) {
  const off = hidden(state);
  return widgets(state).filter(
    (w) =>
      w.skill &&
      w.id !== "personal" &&
      !off.has(w.id) &&
      (state.sources || !["mail", "calendar"].includes(w.id)),
  );
}
export function workspace({ state, api, actions, editable, refresh, screen }) {
  const panel = openPanel();
  if (!panel) return;
  const { modal, error, draw, click, row, node, text, icon, once } = panel;
  const all = widgets(state);
  const title = state.agentLabel || state.agent.name;
  const off = hidden(state);
  const current = state.agent.modules.map((m) => m.id);
  const labels = {
    briefing: "View daily briefing",
    events: "View upcoming events",
    messages: "View inbox",
    sources: "Connections",
    tasks: "Open tasks",
    approvals: "Open approvals",
    activity: "Open activity",
    mcp: "Review MCP tools",
    memory: "Open memory",
    skills: "Explore skills",
  };
  function launch(action, w) {
    const skill = state.skills.find((s) => s.id === w.skill);
    if (
      action === "skill" &&
      !state.sources &&
      ["mail", "calendar"].includes(w.id)
    )
      return;
    if (!actions[action] || (action === "skill" && (!skill || state.paused)))
      return;
    return click(action === "skill" ? skill.name : labels[action], async () => {
      modal.close();
      await actions[action](skill);
    });
  }
  function feature(w, detail = false) {
    const box = detail
      ? node("div", "ws-feature")
      : click("", () => open(w), "ws-feature");
    box.dataset.module = w.id;
    const words = node("span", "aw-words");
    words.append(
      node("strong", "", detail ? w.summary(state) : w.name),
      node("small", "", detail ? w.description : w.summary(state)),
    );
    const art = node("span", "ws-art");
    art.append(icon(w.icon));
    box.append(words, art);
    if (!detail) box.append(icon("next"));
    return box;
  }
  function dashboard() {
    const visible = all.filter((w) => !off.has(w.id));
    const [main, ...rest] = visible;
    const edit = click("Edit widgets", customize, "aw-link", "sliders");
    const bar = node("div", "ws-bar");
    bar.append(node("span", "", title), edit);
    draw(
      "Workspace",
      null,
      [
        bar,
        main && feature(main),
        ...rest.map((w) =>
          row(w.icon, w.name, w.summary(state), () => open(w)),
        ),
        !main && text("Choose Edit widgets to show your tools here."),
      ],
      editable
        ? [click("Manage modules", () => once(manage), "aw-action", "custom")]
        : [],
    );
  }
  function open(w) {
    const list = node("ul", "ws-lines");
    const lines = w.lines(state);
    for (const line of lines.slice(0, 8)) list.append(node("li", "", line));
    if (lines.length > 8)
      list.append(node("li", "", count(lines.length - 8, "more item")));
    const controls = w.actions.map((key) => launch(key, w)).filter(Boolean);
    if (w.form) {
      const create = click(w.form[0], () => capture(w));
      if (confirmed(state).length) controls.push(create);
      else controls.unshift(create);
    }
    if (w.id === "solana")
      controls.unshift(
        click("Open SOL watchlist", () =>
          balances(
            panel,
            api,
            state.paused,
            () => open(w),
            actions.treasuryAlerts,
          ),
        ),
      );
    for (const button of controls.slice(1)) button.className = "aw-link";
    draw(
      w.name,
      dashboard,
      [
        feature(w, true),
        lines.length ? list : text(w.empty),
        state.paused && text("This agent is paused."),
        ...controls.slice(1),
      ],
      controls.slice(0, 1),
    );
  }
  function capture(w) {
    const [heading, ...fields] = w.form;
    const inputs = [];
    const rows = fields.map((name, i) => {
      const label = node("label", "aw-label", name);
      const field = node(i === 2 ? "textarea" : "input", "aw-field");
      field.autocomplete = "off";
      field.maxLength = i === 2 ? 500 : 160;
      if (i === 2) field.rows = 3;
      inputs.push(field);
      label.append(field);
      return label;
    });
    const key = "note." + w.id + "_" + Date.now();
    draw(
      heading,
      () => open(w),
      [
        text(
          "Save a note in " +
            title +
            "’s memory. You choose which notes to share when you run a skill.",
        ),
        w.id === "solana" &&
          text(
            "Use only public data. Never enter private keys or recovery phrases.",
          ),
        ...rows,
      ],
      [
        click("Save note", () =>
          once(async () => {
            const values = inputs.map((field) =>
              field.value.trim().replace(/\s+/g, " "),
            );
            const missing = values.indexOf("");
            if (missing >= 0) {
              error.textContent = "Complete all fields before saving.";
              inputs[missing].focus();
              return;
            }
            const value = fields
              .map((name, i) => name + " — " + values[i])
              .join(". ");
            try {
              await api("remember", { key, value });
            } catch {
              error.textContent =
                "Could not confirm the save. Check Memory before retrying.";
              return;
            }
            try {
              await refresh(true);
              modal.close();
            } catch {
              draw("Note saved", null, [
                text("Reopen the workspace to see the new note."),
              ]);
            }
          }),
        ),
      ],
    );
  }
  function customize() {
    const choices = new Set(off);
    const entries = all.map((w) => {
      const line = node("label", "aw-toggle"),
        check = node("input");
      check.type = "checkbox";
      check.checked = !off.has(w.id);
      check.onchange = () =>
        check.checked ? choices.delete(w.id) : choices.add(w.id);
      line.append(node("span", "aw-words", w.name), check);
      return line;
    });
    draw(
      "Edit widgets",
      dashboard,
      [
        text(
          "Choose what appears on this device. Modules and permissions stay the same.",
        ),
        ...entries,
      ],
      [
        click("Save layout", async () => {
          localStorage.setItem(preference(state), JSON.stringify([...choices]));
          off.clear();
          choices.forEach((x) => off.add(x));
          await refresh(false);
          dashboard();
        }),
      ],
    );
  }
  async function manage() {
    const { modules } = await api("agentList");
    const selected = new Set(current);
    const names = (ids) =>
      modules
        .filter((m) => ids.includes(m.id))
        .map((m) => m.name)
        .join(", ");
    function edit() {
      draw(
        "Manage modules",
        dashboard,
        [
          text(
            "Changes apply to " +
              title +
              " on every linked device. Chat, memory and skills stay available.",
          ),
          moduleChoices(modules, current, selected),
        ],
        [click("Review changes", review)],
      );
    }
    function review() {
      const added = [...selected].filter((id) => !current.includes(id));
      const removed = current.filter((id) => !selected.has(id));
      if (!added.length && !removed.length) {
        error.textContent = "Choose at least one change.";
        return;
      }
      const impact = {
        solana:
          "Saved public addresses and balance readings will be removed. Notes are kept.",
        tools:
          "Pending and approved actions will be revoked. Existing chat tool policies will be cleared.",
        tasks: "Unfinished tasks will be paused.",
        issues: "Active responsibilities will be paused.",
        mcp: "Tool grants will be revoked and MCP feeds turned off.",
        calendar:
          "Calendar reads and event alerts will stop. Reconnecting requires a new opt-in.",
        mail: "Mail reads, inbox alerts and automatic suggestions will stop. Prepared replies will be removed.",
        briefing:
          "Daily planning will be hidden. Your source settings stay unchanged.",
        personal:
          "Sources, device alerts and automatic suggestions will be turned off. Prepared replies will be removed.",
      };
      draw(
        "Review changes",
        edit,
        [
          text(title),
          added.length && node("h3", "", "Enable"),
          added.length && text(names(added)),
          removed.length && node("h3", "", "Disable"),
          removed.length && text(names(removed)),
          ...removed.filter((id) => impact[id]).map((id) => text(impact[id])),
          text(
            "Existing chats and notes stay in this agent. New modules receive no account access.",
          ),
        ],
        [
          click("Apply changes", () =>
            once(async () => {
              try {
                await api("agentModules", {
                  id: state.agent.id,
                  revision: state.agent.revision,
                  modules: [...selected],
                });
              } catch {
                error.textContent =
                  "Update not confirmed. Wait for active work to finish, then reopen Workspace to check the latest modules.";
                return;
              }
              try {
                await refresh(true);
                modal.close();
              } catch {
                error.textContent =
                  "Modules saved. Reopen the app to refresh this workspace.";
              }
            }),
          ),
        ],
      );
    }
    edit();
  }
  if (screen === "treasury") {
    const solana = all.find((w) => w.id === "solana");
    if (solana)
      return balances(
        panel,
        api,
        state.paused,
        () => open(solana),
        actions.treasuryAlerts,
      ).catch(() => dashboard());
  }
  const target = all.find((w) => w.id === screen && !off.has(w.id));
  if (target) open(target);
  else dashboard();
}
