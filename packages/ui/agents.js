// A shared, unprivileged view. Only the host chooses model endpoints and files.
const shapes = {
  mail: "M3 5h18v14H3zM3 6l9 7 9-7",
  calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2M8 17h2",
  briefing: "M5 4h14v16H5zM8 8h8m-8 4h8m-8 4h5",
  personal: "M4 17a8 8 0 0 1 16 0M12 3v3M4 6l2 2M20 6l-2 2M3 17h18M8 21h8",
  "crypto.solana": "M6 4h15l-3 3H3zM3 10.5h15l3 3H6zM6 17h15l-3 3H3z",
  media: "M4 10h16v10H4zM4 10l-1-4 16-3 1 4zM7 6l3 3m3-4 3 3M10 13l4 2-4 2z",
  developer: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 4l-4 16",
  custom: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
  default: "M4 11l8-7 8 7v9h-6v-6h-4v6H4z",
  next: "M9 5l7 7-7 7",
  back: "M15 5l-7 7 7 7",
  close: "M6 6l12 12M6 18L18 6",
  plus: "M12 4v16M4 12h16",
  link: "M10 8l3-3a4.25 4.25 0 016 6l-3 3M14 16l-3 3a4.25 4.25 0 01-6-6l3-3M8 16l8-8",
  tasks: "M9 5h11M9 12h11M9 19h11M2 5l1 1 2-3M2 12l1 1 2-3M2 19l1 1 2-3",
  tools: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 11l3 3 5-6",
  issues: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 8v5m0 3v.1",
  memory: "M12 6Q8 3 3 5v14q5-2 9 1 4-3 9-1V5q-5-2-9 1v14",
  sliders:
    "M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  tick: "M4 12l5 5L20 6",
};
const copy = {
  personal: "Choose mail, calendar and daily planning separately.",
  "crypto.solana": "Watch public SOL balances and compare activity.",
  media: "Turn a brief into a storyboard.",
  developer: "Plan tests and triage issue reports.",
  custom: "Start with chat, memory and skills.",
};
function node(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = cls || "";
  if (text !== undefined) e.textContent = text;
  return e;
}
function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const part = document.createElementNS(svg.namespaceURI, "path");
  part.setAttribute("d", shapes[id]);
  svg.append(part);
  return svg;
}
function symbol(id) {
  const elem = node("span", "aw-symbol");
  elem.dataset.kind = id;
  elem.append(icon(id));
  return elem;
}
export function openPanel() {
  if (document.getElementById("agentWizard")) return;
  const modal = node("dialog");
  modal.id = "agentWizard";
  modal.setAttribute("aria-labelledby", "aw-title");
  const error = node("div", "aw-error");
  error.setAttribute("role", "alert");
  document.body.append(modal);
  let locked = false,
    step = 0;
  const close = () => {
    if (!locked) modal.close();
  };
  modal.oncancel = (e) => {
    if (locked) e.preventDefault();
  };
  modal.onclose = () => modal.remove();
  const text = (s) => node("p", "aw-text", s);
  function click(label, fn, cls = "aw-action", glyph) {
    const b = node("button", cls, label);
    b.type = "button";
    if (glyph) b.prepend(icon(glyph));
    b.onclick = async () => {
      if (locked) return;
      error.textContent = "";
      try {
        await fn();
      } catch {
        error.textContent =
          "Could not complete the request. Check the connection and try again.";
      }
    };
    return b;
  }
  function tool(label, fn, glyph) {
    const b = click("", fn, "aw-icon", glyph);
    b.setAttribute("aria-label", label);
    return b;
  }
  function draw(title, back, children, actions = []) {
    if (!modal.isConnected) return;
    const head = node("div", "aw-header"),
      area = node("div", "aw-content");
    const heading = node("h2", "", title);
    heading.id = "aw-title";
    heading.tabIndex = -1;
    if (back) head.append(tool("Back", back, "back"));
    head.append(heading, tool("Close", close, "close"));
    if (step) {
      const progress = node("div", "aw-progress");
      progress.setAttribute("aria-label", "Step " + step + " of 3");
      for (let i = 1; i <= 3; i++)
        progress.append(node("span", i <= step ? "filled" : ""));
      area.append(progress);
    }
    area.append(...children.filter(Boolean));
    const foot = node("div", "aw-footer");
    error.textContent = "";
    foot.append(error, ...actions);
    modal.replaceChildren(head, area, foot);
    if (!modal.open) modal.showModal();
    heading.focus({ preventScroll: true });
    area.scrollTop = 0;
  }
  function row(id, label, detail, fn, active = false) {
    const b = click("", fn, "aw-choice");
    const words = node("span", "aw-words");
    words.append(node("strong", "", label), node("small", "", detail));
    b.append(symbol(id), words, icon(active ? "tick" : "next"));
    if (active) b.setAttribute("aria-current", "true");
    return b;
  }
  async function once(work) {
    locked = true;
    modal.setAttribute("aria-busy", "true");
    try {
      await work();
    } finally {
      locked = false;
      modal.removeAttribute("aria-busy");
    }
  }

  return {
    modal,
    error,
    text,
    click,
    draw,
    row,
    once,
    setStep: (v) => (step = v),
    node,
    icon,
    symbol,
  };
}
export function moduleChoices(modules, selected, enabled) {
  const toggles = node("div", "aw-toggles");
  const inputs = new Map();
  function mark() {
    for (const [id, check] of inputs) {
      check.checked = enabled.has(id);
      check.disabled = modules.some(
        (m) => enabled.has(m.id) && m.requires.includes(id),
      );
    }
  }
  function toggle(id, on) {
    if (on) {
      enabled.add(id);
      for (const dep of modules.find((m) => m.id === id).requires)
        toggle(dep, true);
    } else enabled.delete(id);
  }
  const sorted = [...modules].sort(
    (a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)),
  );
  for (const m of sorted) {
    const line = node("label", "aw-toggle"),
      check = node("input"),
      words = node("span", "aw-words");
    check.type = "checkbox";
    check.setAttribute("aria-label", m.name);
    inputs.set(m.id, check);
    check.onchange = () => {
      toggle(m.id, check.checked);
      mark();
    };
    const detail =
      m.id === "tasks"
        ? "Plan and run steps. Requires Native tools."
        : m.id === "mcp"
          ? "Requires separate connector setup on the host."
          : m.id === "personal"
            ? "Agenda and inbox skills. Accounts need separate setup."
            : m.description;
    words.append(node("strong", "", m.name), node("small", "", detail));
    line.append(words, check);
    toggles.append(line);
  }
  mark();

  return toggles;
}
export async function agents({
  api,
  current,
  briefingId,
  activate,
  dirty = false,
  local = false,
}) {
  const panel = openPanel();
  if (!panel) return;
  const { modal, error, text, click, draw, row, once, setStep } = panel;
  let data,
    chosen,
    name = "",
    model,
    enabled;
  function go(agent) {
    if (agent.id === current) return close();
    const open = () =>
      once(async () => {
        try {
          await activate(agent.id);
          modal.close();
        } catch {
          error.textContent =
            "This agent or its selected model is unavailable. Check the host settings.";
        }
      });
    if (!dirty) return open();
    setStep(0);
    draw(
      "Switch agent?",
      list,
      [
        text(
          "The attachment will be cleared. Your draft stays with the current agent.",
        ),
      ],
      [click("Remove attachment and switch", open)],
    );
  }
  const original = {
    id: "default",
    template: "default",
    label: "Personal Assistant",
  };
  function list() {
    setStep(0);
    const choices = [original, ...data.agents];
    const rows = choices.map((a) => {
      const name =
        a.id === "default"
          ? "Default profile"
          : "Template · " +
            data.templates.find((t) => t.id === a.template)?.name;
      const duplicate = choices.some(
        (b) => a.id !== b.id && b.label.toLowerCase() === a.label.toLowerCase(),
      );
      return row(
        a.template,
        a.label,
        (a.id === current ? "Current agent" : name) +
          (duplicate ? " · " + a.id.slice(-6) : ""),
        () => go(a),
        a.id === current,
      );
    });
    const selected = choices.find((a) => a.id === current);
    draw(
      "My agents",
      null,
      [
        ...rows,
        ...(data.management || [])
          .filter((a) => a.id !== current || a.archived)
          .map((a) =>
            click(
              (a.archived ? "Reopen " : "Archive ") + a.label,
              () => manage(a),
              "aw-link",
            ),
          ),
        data.sharing &&
          selected &&
          current !== "default" &&
          click(
            "Link this agent to another device",
            () => once(() => invite(selected)),
            "aw-link",
            "link",
          ),
        data.join && click("Enter an agent code", join, "aw-link", "link"),
      ],
      [
        click(
          "Create agent",
          () => {
            name = "";
            model = data.models[0]?.key;
            chosen = null;
            pick();
          },
          "aw-action",
          "plus",
        ),
      ],
    );
  }
  function manage(agent) {
    const action = agent.archived ? "Reopen" : "Archive";
    draw(
      action + " " + agent.label + "?",
      list,
      [
        text(
          agent.archived
            ? "Linked devices regain access and configured checks resume. Review pending work before continuing."
            : "Switch away first. Linked devices lose access until you reopen this agent. Scheduled checks stop and outstanding invitations expire.",
        ),
        text(
          "Your model, chats, notes and pending actions stay saved. No action is replayed. Archived agents still count toward the 32-agent limit.",
        ),
      ],
      [
        click(action, () =>
          once(async () => {
            try {
              await api("agentLifecycle", {
                id: agent.id,
                generation: agent.generation,
                archived: !agent.archived,
              });
              data = await api("agentList");
              list();
            } catch {
              error.textContent =
                "The agent may be busy or changed. Reopen My agents and try again.";
            }
          }),
        ),
      ],
    );
  }
  async function invite(agent) {
    const { code } = await api("agentInvite", { id: agent.id });
    draw(
      "Link " + agent.label,
      list,
      [
        text(
          "On your other paired device, open My agents and choose Enter an agent code.",
        ),
        node("div", "aw-code", code.match(/.{4}/g).join(" ")),
        text(
          "This code gives access to this agent’s full history and memory. It works once and expires in 5 minutes.",
        ),
      ],
      [click("Done", list)],
    );
  }
  function join() {
    const field = node("input", "aw-field");
    field.placeholder = "16-character code";
    field.setAttribute("aria-label", "Agent code");
    field.autocomplete = "off";
    field.spellcheck = false;
    field.maxLength = 24;
    draw(
      "Link an agent",
      list,
      [
        text(
          "Enter the temporary code from a device that already has access, or from the server operator.",
        ),
        field,
        text(
          "This device will have access to the agent’s messages and memory.",
        ),
      ],
      [
        click("Link agent", () =>
          once(async () => {
            let agent;
            try {
              agent = await api("agentLink", {
                code: field.value.replace(/\s/g, "").toLowerCase(),
              });
            } catch {
              error.textContent =
                "That code is unavailable. Request a fresh code.";
              return;
            }
            await done(agent, "Agent linked");
          }),
        ),
      ],
    );
  }
  async function done(agent, title) {
    setStep(0);
    data.agents = [...data.agents.filter((a) => a.id !== agent.id), agent];
    draw(
      title,
      list,
      [row(agent.template, agent.label, "Open this agent", () => go(agent))],
      [click("Back to my agents", list, "aw-link")],
    );
  }
  function pick() {
    setStep(1);
    draw("Choose a specialty", list, [
      text("Pick a starting point. You can adjust the modules next."),
      ...data.templates.map((t) =>
        row(
          t.id,
          t.name,
          copy[t.id],
          () => {
            if (chosen?.id !== t.id) {
              chosen = t;
              enabled = new Set(t.modules);
            }
            setup();
          },
          chosen?.id === t.id,
        ),
      ),
    ]);
  }
  function setup() {
    setStep(2);
    const input = node("input", "aw-field");
    input.placeholder = "e.g. Nova";
    input.value = name;
    input.maxLength = 40;
    input.autocomplete = "off";
    input.oninput = () => {
      name = input.value;
      error.textContent = "";
    };
    const options = node("select", "aw-field");
    for (const m of data.models)
      options.add(new Option(m.name + " · " + m.provider, m.key));
    options.value = model || "";
    options.onchange = () => (model = options.value);
    const label = (title, field) => {
      const l = node("label", "aw-label", title);
      l.append(field);
      return l;
    };
    const toggles = moduleChoices(data.modules, chosen.modules, enabled);
    draw(
      "Set up your agent",
      pick,
      [
        label("Agent name", input),
        label("Model", options),
        !data.models.length && text("Configure a model in Settings first."),
        node("h3", "", "Modules"),
        text("Chat, memory and skills are included."),
        toggles,
      ],
      [
        click("Review agent", () => {
          name = name.trim().normalize("NFC");
          if (
            !name ||
            /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) ||
            [original, ...data.agents].some(
              (a) => a.label.toLowerCase() === name.toLowerCase(),
            )
          ) {
            error.textContent =
              "Choose a unique agent name, up to 40 characters.";
            input.focus();
            return;
          }
          if (!model) {
            error.textContent = "Configure a model first.";
            return;
          }
          review();
        }),
      ],
    );
  }
  function review() {
    setStep(3);
    const selected = data.models.find((m) => m.key === model);
    const summary = node("dl", "aw-summary");
    for (const [term, value] of [
      ["Model", selected.name + " · " + selected.provider],
      [
        "Modules",
        data.modules
          .filter((m) => enabled.has(m.id))
          .map((m) => m.name)
          .join(", ") || "Core only",
      ],
      ["Access", local ? "This Windows profile" : "This device only"],
    ]) {
      summary.append(node("dt", "", term), node("dd", "", value));
    }
    const identity = node("div", "aw-identity"),
      words = node("span", "aw-words");
    words.append(node("strong", "", name), node("small", "", chosen.name));
    identity.append(symbol(chosen.id), words);
    draw(
      "Review agent",
      setup,
      [
        identity,
        summary,
        text(
          "Starts with empty memory and chat history. Account connections and permissions stay with the original agent.",
        ),
        text(
          "Messages go to the selected model. Backups must be configured separately.",
        ),
      ],
      [
        click("Create agent", () =>
          once(async () => {
            let agent;
            try {
              agent = await api("agentCreate", {
                name,
                template: chosen.id,
                model,
                modules: [...enabled],
              });
            } catch {
              error.textContent =
                "Creation could not be confirmed. Reopen My agents before retrying.";
              return;
            }
            if (dirty) return done(agent, "Agent created");
            try {
              await activate(agent.id);
              modal.close();
            } catch {
              await done(agent, "Agent created");
            }
          }),
        ),
      ],
    );
  }
  try {
    data = await api("agentList");
    list();
    const target = [original, ...data.agents].find((a) => a.id === briefingId);
    if (target && target.id !== current) await go(target);
  } catch (e) {
    modal.remove();
    throw e;
  }
}
