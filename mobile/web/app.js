import { versions } from "./versions.js";
import { pageRequest, reconcile } from "./memory-page.js";
const messageDrafts = new Map(),
  noteDrafts = new Map();
import { excerpts } from "./excerpts.js";
import { skillEditor } from "./skill-editor.js";
import { agents } from "./agents.js";
import { workspace, shortcuts } from "./workspace.js";
let activeAgent = sessionStorage.getItem("hatchAgent") || null,
  agentEpoch = 0;
import { describeStep, outcome } from "./steps.js";
const $ = (q) => document.querySelector(q),
  chat = $("#chat"),
  prompt = $("#prompt"),
  sheet = $("#sheet"),
  panel = $("#body"),
  send = $("#send");
const paths = {
  workspace: "M3 3h7v10H3zM14 3h7v6h-7zM14 13h7v8h-7zM3 17h7v4H3z",
  agents:
    "M12 3a4 4 0 1 1 0 8 4 4 0 1 1 0-8ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M3 4v5M.5 6.5h5",
  menu: "M3 7h18M3 16h12",
  new: "M14 4H5q-2 0-2 2v13q0 2 2 2h13q2 0 2-2v-8M9 15l1-4L19 2l3 3-9 9Z",
  down: "M6 9l6 6 6-6",
  plus: "M12 4v16M4 12h16",
  back: "M14 5l-7 7 7 7",
  close: "M6 6l12 12M6 18L18 6",
  up: "M12 20V4m-7 7 7-7 7 7",
  stop: "M6 6H18V18H6Z",
  mail: "M3 5h18v14H3ZM3 6l9 7 9-7",
  plan: "M9 6h12M9 12h12M9 18h12M2 5l2 2 3-4M2 11l2 2 3-4M2 18h3",
  spark: "M10 3Q10 12 2 13Q10 13 10 22Q11 13 19 13Q10 12 10 3ZM19 2v6m-3-3h6",
  copy: "M8 8h13v13H8ZM4 16H3V3h13v1",
  sync: "M20 6v5h-5m5 0A8 8 0 0 0 5 7m-1 11v-5h5m-5 0a8 8 0 0 0 15 4",
  shield: "M12 2l9 4v5q0 7-9 11Q3 18 3 11V6ZM8 12l3 3 5-6",
  link: "M10 8l4-4a4 4 0 0 1 6 6l-4 4M8 10l-4 4a4 4 0 0 0 6 6l4-4M8 16l8-8",
  moon: "M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z",
  chat: "M4 4h16v13H9l-5 4Z",
  more: "M4 7h16M4 17h16M8 4v6m8 4v6",
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    p = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const [k, v] of Object.entries({
    d: paths[name],
    fill: name === "stop" ? "currentColor" : "none",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": 1.8,
  }))
    p.setAttribute(k, v);
  svg.append(p);
  return svg;
}
const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    e.className = cls || "";
    if (text) e.textContent = text;
    return e;
  },
  note = (t) => el("p", t),
  box = (t) => el("div", t, "evidence");
let state,
  thread,
  model = "auto",
  busy = false,
  mode = "",
  timer,
  token = sessionStorage.hatch || "",
  requesting = false;
let android,
  requestedAlerts,
  nativeEnabled = false,
  openDigest = false;
async function openAlerts() {
  const panel = document.getElementById("agentWizard");
  if (panel) {
    if (
      panel.hasAttribute("aria-busy") ||
      !panel.querySelector("[data-treasury-view]")
    )
      return toast(
        "Finish this screen, then open your agent to review updates.",
      );
    panel.close();
    panel.remove();
  }
  if (!state.workspace) return inbox();
  const profiles = await api("alertProfiles");
  if (!profiles.length) return myAgents();
  const current = activeAgent || "default";
  const visit = (a) =>
    a.id === current
      ? a.treasury
        ? openWorkspace("treasury")
        : inbox()
      : myAgents(a.id, !!a.treasury);
  if (profiles.length === 1 && profiles[0].id === current)
    return visit(profiles[0]);
  show("Briefings", [
    note("Choose an agent to review its updates."),
    ...profiles.map((a) =>
      entry(
        a.label,
        a.treasury
          ? "SOL watchlist"
          : a.id === "default"
            ? "Default profile"
            : a.id,
        () => visit(a),
      ),
    ),
  ]);
}
function onAndroid(message) {
  if (message === "open") {
    openDigest = true;
    if (state && token && !busy) {
      openDigest = false;
      return openAlerts();
    }
    return;
  }
  if (message === "allowed" && token) {
    const request = requestedAlerts;
    requestedAlerts = undefined;
    if (!request || request.epoch !== agentEpoch) return;
    return api("notifications", { enabled: true, id: request.id }).then(
      ({ key }) => {
        state.channel = true;
        if (request.id)
          state.alertSources = [
            ...new Set([...state.alertSources, request.id]),
          ];
        else state.notifications = true;
        android.postMessage(key);
      },
    );
  }
  if (message === "denied") {
    nativeEnabled = false;
    return toast("Allow notifications in Android settings.");
  }
  if (message === "off" || message === "on") {
    nativeEnabled = message === "on";
    if (sheet.open && $("h2").textContent === "Settings" && state) settings();
    if (sheet.open && $("h2").textContent === "Treasury alerts" && state)
      return treasuryAlerts();
    if (sheet.open && $("h2").textContent === "Connections" && state)
      return sources();
  }
}
window.addEventListener("message", (e) => {
  if (e.data !== "HatchAlerts" || !e.ports[0] || e.source) return;
  android = e.ports[0];
  android.onmessage = (event) => guard(() => onAndroid(event.data))();
});
async function treasuryAlerts() {
  await refresh();
  show(
    "Treasury alerts",
    [
      note(
        "Android checks for low balances, reports and flagged transaction, token or market changes when tracking is enabled. Only a count appears on the lock screen. Open HatchAI for details.",
      ),
      notificationButton({ id: "treasury", name: "treasury" }),
    ],
    () => openWorkspace("treasury"),
  );
}
function notificationButton(source) {
  if (!android) return null;
  const enabled =
    nativeEnabled &&
    (source ? state.alertSources.includes(source.id) : state.notifications);
  return btn(
    (enabled
      ? "Turn off Android notifications"
      : "Enable Android notifications") + (source ? " for " + source.name : ""),
    async () => {
      if (!enabled) {
        if (state.paused)
          return toast("Resume activity before enabling notifications.");
        requestedAlerts = { epoch: agentEpoch, id: source?.id };
        android.postMessage("request");
        return;
      }
      const result = await api("notifications", {
        enabled: false,
        id: source?.id,
      });
      if (source)
        state.alertSources = state.alertSources.filter(
          (id) => id !== source.id,
        );
      else state.notifications = false;
      if (!result.active) android.postMessage("disable");
      else if (source?.id === "treasury") await treasuryAlerts();
      else if (source) await sources();
      else await settings();
    },
    "mail",
  );
}

function picked(role) {
  return state.models[model === "auto" ? state.routes[role] : model];
}
function toast(message) {
  const t = $("#toast");
  (sheet.open ? sheet : document.body).append(t);
  t.textContent = message;
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (t.hidden = true), 4400);
}
function guard(fn) {
  return async (e) => {
    e?.preventDefault();
    try {
      await fn(e);
    } catch {
      toast("Something went wrong. Check the host, permissions and model.");
    }
  };
}
function btn(label, fn, symbol, cls) {
  const b = el("button", label, cls);
  b.type = "button";
  if (symbol) b.prepend(icon(symbol));
  b.onclick = guard(async (e) => {
    b.disabled = true;
    try {
      await fn(e);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
function entry(label, desc, fn) {
  const b = btn("", fn, null, "entry");
  b.append(el("span", label), el("small", desc));
  return b;
}
function show(title, children, back = menu) {
  delete sheet.dataset.memoryDetail;
  delete sheet.dataset.mcpResult;
  delete sheet.dataset.reply;
  delete sheet.dataset.contextTurn;
  delete sheet.dataset.pendingNote;
  $("h2").textContent = title;
  panel.replaceChildren(...children.filter(Boolean));
  $("#back").hidden = !back;
  $("#back").onclick = guard(back);
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const close = () => sheet.close();
function reset() {
  token = "";
  sessionStorage.removeItem("hatch");
  sessionStorage.removeItem("hatchAgent");
  location.reload();
}
async function api(op, p = {}, stream, signal, agent = activeAgent) {
  const epoch = agentEpoch;
  const res = await fetch("/api", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      op,
      p,
      model: agent !== activeAgent ? "auto" : model,
      agent,
    }),
    signal,
  });
  if (res.status === 401 && op !== "pair" && op !== "resume") {
    reset();
    throw Error();
  }
  if (epoch !== agentEpoch) throw Error("Agent changed");
  if (
    res.status === 403 &&
    op === "snapshot" &&
    agent === activeAgent &&
    activeAgent &&
    !state
  ) {
    sessionStorage.removeItem("hatchAgent");
    activeAgent = null;
    toast("Agent unavailable. Opened the default profile.");
    return api("snapshot", { paged: true });
  }
  if (res.status === 403 && op === "sync" && activeAgent)
    return { unavailable: true };
  if (!res.ok) throw Error();
  if (!stream) {
    const result = await res.json();
    if (epoch !== agentEpoch) throw Error("Agent changed");
    return result;
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let partial = "",
    done = false;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    const lines = (partial + next.value).split("\n");
    partial = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === "error" && event.code === "context_limit")
        throw Error("context_limit");
      if (event.type === "text") stream(event.delta);
      if (event.type === "complete") done = true;
    }
  }
  if (!done) throw Error();
}
function alerts() {
  return ranked().filter(({ item }) => item.alert);
}
function ranked() {
  return state.sources
    .flatMap((source) => source.items.map((item) => ({ source, item })))
    .sort(
      (a, b) =>
        Number(b.item.alert) - Number(a.item.alert) ||
        Number(b.item.eligible) - Number(a.item.eligible) ||
        b.item.score - a.item.score ||
        a.item.id.localeCompare(b.item.id),
    );
}
const hasModule = (id) => state.agent.modules.some((m) => m.id === id);
const hasBriefing = () => hasModule("personal") || hasModule("briefing");
const wantsMail = () => hasModule("personal") || hasModule("mail");
const wantsCalendar = () => hasModule("personal") || hasModule("calendar");
const hasFeeds = () => wantsMail() || wantsCalendar();
const feedTitle = () =>
  hasBriefing()
    ? "Daily briefing"
    : wantsCalendar()
      ? wantsMail()
        ? "Mail and events"
        : "Upcoming events"
      : "Inbox";
function myAgents(briefingId, treasury = false) {
  if (busy || requesting) return;
  close();
  return agents({
    api,
    briefingId: typeof briefingId === "string" ? briefingId : undefined,
    current: activeAgent || "default",

    activate: (id) => activateAgent(id, briefingId, treasury),
  });
}
async function activateAgent(id, briefingId, treasury) {
  const next = id === "default" ? null : id;
  const snapshot = await api(
    "snapshot",
    { paged: true },
    undefined,
    undefined,
    next,
  );
  if (busy || requesting) throw Error("Busy");
  messageDrafts.set(activeAgent, { text: prompt.value, thread });
  agentEpoch++;
  activeAgent = next;
  state = snapshot;
  model = "auto";
  thread = undefined;
  mode = "";
  lastRevision = undefined;
  offline = false;
  $("#sidebar").hidden = true;
  $("#sidebar nav").replaceChildren();
  $("#recent").replaceChildren();
  panel.replaceChildren();
  $("#toast").hidden = true;
  if (next) sessionStorage.setItem("hatchAgent", next);
  else sessionStorage.removeItem("hatchAgent");
  const draft = messageDrafts.get(next);
  await openChat(
    draft?.text && snapshot.threads.some((t) => t.id === draft.thread)
      ? draft.thread
      : undefined,
  );
  prompt.value = draft?.text || "";
  resize();
  update();
  if (typeof briefingId === "string")
    await (treasury ? openWorkspace("treasury") : inbox());
}
function rebuildNavigation() {
  $("#sidebar").hidden = true;
  $("#sidebar nav").replaceChildren();
  if (
    (mode === "tools" && !hasModule("tools")) ||
    (mode === "plan" && !hasModule("tasks"))
  )
    mode = "";
}
async function openWorkspace(screen) {
  if (busy || requesting) return;
  close();
  await refresh();
  workspace({
    state,
    api,
    screen,
    editable: !!activeAgent && state.workspace,
    actions: {
      memory,
      tasks,
      approvals,
      skills: skillMenu,
      skill: chooseSkill,
      treasuryAlerts:
        android && activeAgent && state.workspace ? treasuryAlerts : undefined,
      briefing: inbox,
      events: () => inbox("calendar"),
      messages: () => inbox("mail"),
      mcp: mcpMenu,
      sources,
    },
    refresh: async (changed) => {
      if (changed) await refresh();
      rebuildNavigation();
      update();
      if (!thread) renderTurns([]);
      else if (changed) await reloadTurns();
    },
  });
}
function navigation() {
  return [
    state.workspace && btn("My agents", myAgents, "agents"),
    btn("Workspace", () => openWorkspace(), "workspace"),
    ...shortcuts(state).map((w) =>
      btn(w.name, () => openWorkspace(w.id), "spark"),
    ),
    (hasFeeds() || hasBriefing()) && btn(feedTitle(), inbox, "mail"),
    btn("Skills", skillMenu, "spark"),
    hasModule("tasks") && btn("Tasks", tasks, "plan"),
    hasModule("tools") && btn("Approvals", approvals, "shield"),
    btn("Memory", memory, "spark"),
    (hasFeeds() || hasModule("mcp")) && btn("Connections", sources, "link"),
    btn("Settings", settings, "more"),
  ].filter(Boolean);
}
function sidebar() {
  if (!state.server) return;
  const side = $("#sidebar");
  if (side.hidden) {
    side.hidden = false;
    side.querySelector("nav").append(
      btn("New chat", () => openChat(), "new"),
      btn("History and search", menu, "chat"),
      ...navigation(),
    );
  }
  $("#connection").textContent = offline
    ? "Reconnecting…"
    : (state.agentLabel || "Personal Server") + " · " + state.server.device;
  $("#recent").replaceChildren(
    ...state.threads.map((t) =>
      btn(
        t.title || "New chat",
        () => openChat(t.id),
        null,
        t.id === thread ? "current" : "",
      ),
    ),
  );
  for (const b of side.querySelectorAll("button"))
    b.disabled = busy || requesting;
}
function update() {
  sidebar();
  const m = picked(mode === "plan" ? "plan" : "chat");
  $("#model").replaceChildren(
    el(
      "span",
      state.agentLabel ||
        (model === "auto" && state.models.length > 1 ? "Auto · " : "") + m.name,
    ),
    icon("down"),
  );
  $("#mode").textContent =
    mode === "plan"
      ? "Plan mode"
      : mode === "tools"
        ? "Tools enabled"
        : mode === "memory"
          ? "Memory on"
          : hasModule("tools")
            ? "Tools"
            : "Options";
  $("#mode").classList.toggle("on", !!mode);
  send.replaceChildren(icon(busy ? "stop" : "up"));
  send.ariaLabel = busy ? "Stop" : "Send";
  for (const e of [$("#model"), $("#menu"), $("#new"), $("#plus"), $("#mode")])
    e.disabled = busy || requesting;
  const pending = state.actions.filter((a) => a.state === "pending").length,
    n = alerts().length;
  $("#notice").replaceChildren();
  if (!busy) {
    if (state.paused)
      $("#notice").append(btn("Activity paused", settings, "shield"));
    else if (pending)
      $("#notice").append(
        btn("Pending approval · " + pending, approvals, "shield"),
      );
    else if (n) {
      const { source, item } = alerts()[0];
      const message =
        source.kind === "calendar"
          ? item.reason
          : item.kind === "followup"
            ? "Follow up"
            : item.needsAnswer
              ? "Your input needed"
              : item.prepared
                ? "Reply ready"
                : "Draft a reply";
      $("#notice").append(
        btn(
          message +
            " · " +
            item.subject.slice(0, 42) +
            (item.subject.length > 42 ? "…" : ""),
          () => detail(source, item),
          source.kind === "calendar" ? "plan" : "mail",
        ),
      );
    }
  }
}
async function refresh(before) {
  const previous = state?.agent.revision;
  const base = state;
  const result = await api("snapshot", pageRequest(base, before));
  state = reconcile(base, result);
  if (previous !== undefined && previous !== state.agent.revision) {
    rebuildNavigation();
    if (!thread) renderTurns([]);
  }
  update();
}
async function boot() {
  await refresh();
  $("#gate").hidden = true;
  $("#app").hidden = false;
  await openChat();
  if (!state.channel && nativeEnabled) android?.postMessage("disable");
  if (openDigest) {
    openDigest = false;
    await openAlerts();
  }
}
$("#pair").onsubmit = guard(async () => {
  try {
    token = (
      await api("pair", {
        remember: $("#rememberDevice").checked,
        code: $("#code").value.trim().toLowerCase(),
      })
    ).session;
    sessionStorage.hatch = token;
    $("#code").value = "";
  } catch {
    return toast("Check the address and pairing code.");
  }
  await boot();
});
function copy(text) {
  return btn(
    "Copy",
    async () => {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    },
    "copy",
  );
}
function formatted(text) {
  const result = el("div", null, "answer");
  // Recognize a small formatting subset. All content stays in text nodes.
  const blocks = text.split(/^`{3}[^\n]*\n?/gm);
  blocks.forEach((block, index) => {
    if (index % 2) {
      result.append(el("pre", block));
      return;
    }
    for (const part of block.split(
      /(\*\*[^*\n]+\*\*|`[^`\n]+`|^#{1,4} [^\n]+)/gm,
    )) {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4)
        result.append(el("strong", part.slice(2, -2)));
      else if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
        result.append(el("code", part.slice(1, -1)));
      else if (/^#{1,4} /.test(part))
        result.append(el("strong", part.replace(/^#{1,4} /, ""), "subtitle"));
      else result.append(part);
    }
  });
  return result;
}
function answer(t) {
  chat.append(formatted(t), copy(t));
}
function memoryChat() {
  if (state.paused) return toast("Resume activity to use memory.");
  if (!/^(127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(picked("chat").provider))
    return toast("Choose a local model on the host to chat with memory.");
  mode = "memory";
  close();
  update();
  prompt.focus();
}
async function reloadTurns() {
  await refresh();
  if (thread)
    renderTurns((await api("history", { references: true, id: thread })).turns);
}
function memoryInfo(turn) {
  const c = turn.context;
  if (!c?.memory) return;
  const suggestion = (turn.notes || state.memory).find(
    (m) => m.id === c.suggestion,
  );
  if (suggestion?.state === "pending") {
    chat.append(
      btn(
        "Review suggestion",
        async () => {
          await refresh();
          const updated = (
            await api("history", { references: true, id: thread })
          ).turns.find((t) => t.id === turn.id);
          const m = (updated?.notes || state.memory).find(
            (item) =>
              item.id === suggestion.id &&
              item.version === suggestion.version &&
              item.state === "pending",
          );
          if (!m) return reloadTurns();
          const decide = async (action) => {
            await api("memory", { id: m.id, version: m.version, action });
            close();
            await reloadTurns();
            toast(
              action === "confirm" ? "Note confirmed" : "Suggestion dismissed",
            );
          };
          show(
            "Suggested memory",
            [
              note("From your message · " + (m.repo || "Personal")),
              box(m.value),
              note(
                "Once confirmed, this note will be available in other chats in this profile or project.",
              ),
              btn("Confirm note", () => decide("confirm"), null, "primary"),
              btn("Dismiss", () => decide("reject")),
            ],
            null,
          );
          sheet.dataset.pendingNote = m.id + "@" + m.version;
        },
        "spark",
        "memory-link",
      ),
    );
  }
  chat.append(
    btn(
      "Context · " +
        c.sources.length +
        " " +
        (c.sources.length === 1 ? "note" : "notes") +
        (c.summary.length ? " · summary" : ""),
      async () => {
        await refresh();
        const turns = (await api("history", { references: true, id: thread }))
          .turns;
        const current = turns.find((t) => t.id === turn.id)?.context;
        if (!current) return renderTurns(turns);
        const items = [
          note(
            "The model received " +
              current.recent.length +
              " recent exchanges from this chat.",
          ),
        ];
        for (const ref of [...current.preferences, ...current.sources]) {
          const m = (
            turns.find((t) => t.id === turn.id)?.notes || state.memory
          ).find(
            (n) =>
              n.id === ref.id &&
              n.version === ref.version &&
              n.state === "confirmed",
          );
          if (m)
            items.push(
              note(
                (m.repo || "Personal") +
                  " · " +
                  (m.key.startsWith("note.") ? "Note" : m.key) +
                  " · v" +
                  m.version,
              ),
              box(m.value),
            );
        }
        if (current.summary.length)
          items.push(note("Earlier excerpts used in this answer"));
        for (const excerpt of excerpts(current, turns))
          items.push(box(excerpt));
        show(
          "Answer context",
          [...items, btn("Manage memory", memory, "spark")],
          null,
        );
        sheet.dataset.contextTurn = turn.id;
      },
      "spark",
      "memory-link",
    ),
  );
}
function scroll() {
  chat.scrollTop = chat.scrollHeight;
}
function resize() {
  prompt.style.height = "auto";
  prompt.style.height = prompt.scrollHeight + "px";
}
prompt.oninput = resize;
function compose(text) {
  close();
  prompt.value = text;
  resize();
  prompt.focus();
}
async function openChat(id) {
  const turns = id
    ? (await api("history", { references: true, id })).turns
    : [];
  if (busy && id !== thread) return;
  close();
  thread = id;
  mode = "";
  prompt.value = "";
  resize();
  update();
  renderTurns(turns);
}
function renderTurns(turns) {
  chat.replaceChildren();
  if (!turns.length) {
    const area = el("div", null, "welcome"),
      logo = el("img"),
      actions = el("div", null, "suggestions");
    logo.src = "/icon.png";
    logo.width = 68;
    logo.alt = "";
    if (state.agent.revision) {
      for (const skill of state.skills.filter((s) =>
        shortcuts(state).some((w) => w.skill === s.id),
      ))
        actions.append(btn(skill.name, () => chooseSkill(skill), "spark"));
      actions.append(
        btn("Workspace", () => openWorkspace(), "workspace"),
        btn("Explore skills", skillMenu, "spark"),
        btn("View memory", memory, "chat"),
      );
    } else
      actions.append(
        btn("View daily briefing", inbox, "mail"),
        btn(
          "Plan a task",
          () => {
            mode = "plan";
            update();
            compose("");
          },
          "plan",
        ),
        btn("Help me write", () => compose("Help me write "), "spark"),
      );
    area.append(
      logo,
      el(
        "h1",
        state.agentLabel ||
          (state.agent.revision ? state.agent.name : "How can I help?"),
      ),
    );
    if (state.agent.revision)
      area.append(
        el(
          "small",
          state.agentLabel
            ? state.agent.revision === 1
              ? state.agent.name
              : state.agent.modules
                  .filter((m) =>
                    [
                      "personal",
                      "mail",
                      "calendar",
                      "briefing",
                      "media",
                      "solana",
                      "developer",
                    ].includes(m.id),
                  )
                  .map((m) => m.name)
                  .join(" · ") || "Custom agent"
            : "Agent · " + state.agent.id,
        ),
      );
    area.append(actions);
    chat.append(area);
  }
  for (const t of turns) {
    chat.append(el("div", t.prompt, "user"));
    if (t.status === "done") {
      answer(t.answer);
      memoryInfo(t);
    } else
      chat.append(
        note(
          {
            cancelled: "Generation stopped",
            withdrawn: "Answer withdrawn",
            running: "In progress",
          }[t.status] || "Answer unavailable",
        ),
      );
  }
  scroll();
}
async function ensure() {
  if (!thread) thread = await api("create", { plan: mode === "plan" });
  return thread;
}
$("#composer").onsubmit = guard(async () => {
  if (busy) return api("stop");
  const text = prompt.value.trim();
  if (!text || requesting) return;
  if (text === "/memory" || text === "/memorie") {
    prompt.value = "";
    resize();
    return memoryChat();
  }
  if (text === "/mcp") {
    if (!hasModule("mcp")) return toast("MCP is disabled for this agent.");
    prompt.value = "";
    resize();
    return mcpMenu();
  }
  if (text === "/skills") {
    prompt.value = "";
    resize();
    return skillMenu();
  }
  requesting = true;
  prompt.readOnly = true;
  update();
  try {
    const id = await ensure();
    if (!(await api("match", { id, plan: mode === "plan" })))
      return toast("Start a new chat for this provider.");
    busy = true;
    update();
    prompt.value = "";
    resize();
    chat.querySelector(".welcome")?.remove();
    const output = el("div", "", "answer");
    chat.append(el("div", text, "user"), output);
    scroll();
    if (mode === "plan") {
      await api("plan", { id, text });
      mode = "";
      await refresh();
      await openChat(id);
      await tasks();
    } else {
      await api(
        "send",
        { id, text, memory: mode === "memory", tools: mode === "tools" },
        (delta) => {
          const follow =
            chat.scrollHeight - chat.scrollTop - chat.clientHeight < 90;
          output.textContent += delta;
          if (follow) scroll();
        },
      );
      if (mode === "memory") return await reloadTurns();
      output.replaceWith(formatted(output.textContent));
      chat.append(copy(output.textContent));
      scroll();
    }
  } catch (error) {
    if (error.message === "context_limit") {
      toast(
        "Model context limit reached. Shorten the message or selected material, use fewer tools, or choose a larger context.",
      );
    } else if (mode === "plan") {
      toast("Plan rejected. Check permissions and the model.");
    } else toast("Generation stopped. You can try again.");
    const retryMode = mode;
    await openChat(thread);
    mode = retryMode;
    prompt.value = text;
    resize();
  } finally {
    busy = false;
    requesting = false;
    prompt.readOnly = false;
    update();
    await refresh();
  }
});
function models() {
  const choose = async (i) => {
    model = i;
    update();
    if (thread && !(await api("match", { id: thread, plan: mode === "plan" })))
      await openChat();
    close();
  };
  const auto = entry(
    "Automatic",
    ["chat", "plan", "draft"]
      .map(
        (role, i) =>
          ["Chat", "Plan", "Drafts"][i] +
          " · " +
          state.models[state.routes[role]].name +
          " (" +
          state.models[state.routes[role]].provider +
          ")",
      )
      .join("\n"),
    () => choose("auto"),
  );
  if (model === "auto") auto.classList.add("selected");
  show(
    "Choose a model",
    [
      note("Chats stay with their original provider."),
      auto,
      ...state.models.map((m, i) => {
        const b = entry(m.name, m.provider, () => choose(i));
        if (model === i) b.classList.add("selected");
        return b;
      }),
    ],
    null,
  );
}
async function menu() {
  await refresh();
  const search = el("input"),
    list = el("div", null, "list");
  search.id = "historySearch";
  search.placeholder = "Search chats";
  search.ariaLabel = search.placeholder;
  const draw = (s = "", ids = []) => {
    list.replaceChildren(
      ...state.threads
        .filter(
          (t) => !s || ids.includes(t.id) || t.title?.toLowerCase().includes(s),
        )
        .map((t) => btn(t.title || "New chat", () => openChat(t.id), "chat")),
    );
  };
  search.oninput = guard(async () => {
    const q = search.value.trim().toLowerCase(),
      ids = q ? await api("search", { query: q }) : [];
    if (q === search.value.trim().toLowerCase()) draw(q, ids);
  });
  draw();
  show(
    "HatchAI",
    [btn("New chat", () => openChat(), "new"), ...navigation(), search, list],
    null,
  );
}
function manageSkillsPaused() {
  show(
    "Skills",
    [note("Resume activity to run skills."), btn("My skills", manageSkills)],
    menu,
  );
}
const manageSkills = skillEditor({
  api,
  show,
  action: (label, fn, primary) =>
    btn(label, fn, null, primary ? "primary" : ""),
  entry,
  back: skillMenu,
});
async function skillMenu() {
  await refresh();
  if (state.paused) return manageSkillsPaused();
  const m = picked("chat");
  if (!/^(127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(m.provider)) {
    return show(
      "Skills",
      [
        note("Choose a local model on the host to use private sources."),
        btn("My skills", manageSkills),
        btn("Choose a model", models, "spark"),
      ],
      menu,
    );
  }
  show(
    "Skills",
    [
      note(
        "Choose a skill. Review the data before sending it to the model on the host.",
      ),
      btn("My skills", manageSkills, "plus"),
      ...state.skills.map((s) =>
        entry(
          s.name,
          (s.version ? "Custom · v" + s.version + " · " : "") + s.description,
          () => chooseSkill(s),
        ),
      ),
    ],
    menu,
  );
}
function chooseSkill(s) {
  const repo = state.threads.find((t) => t.id === thread)?.repo || undefined;
  const question = el("textarea");
  question.ariaLabel = "Skill question";
  question.value = prompt.value.trim().slice(0, 2000) || s.example || "";
  question.maxLength = 2000;
  question.placeholder = "What would you like to know?";
  question.rows = 3;
  const choices = [];
  const add = (id, label, description) => {
    const check = el("input");
    check.type = "checkbox";
    const row = el("label", null, "skill-source"),
      copy = el("span");
    copy.append(el("strong", label), el("small", description));
    row.append(check, copy);
    choices.push({ id, row, check });
  };
  let notesPage = state;
  function addNotes(rows) {
    if (s.kinds.includes("note"))
      for (const n of rows) {
        if (
          n.state === "confirmed" &&
          n.key?.startsWith("note.") &&
          (!n.repo || n.repo === repo)
        )
          add(n.id, n.key, n.value.slice(0, 120));
      }
  }
  addNotes(state.memory);
  const warnings = [];
  for (const src of state.sources) {
    if (
      !s.kinds.includes(src.kind === "calendar" ? "calendar" : "mail") ||
      !src.enabled
    )
      continue;
    if (
      src.failed ||
      !src.checked ||
      Date.now() - Date.parse(src.checked) > 600000
    ) {
      warnings.push(note(src.name + " · Data unavailable"));
      continue;
    }
    for (const i of src.items)
      add(i.id, i.subject, src.name + " · " + senderOrTime(src, i));
  }
  const pageable = () => s.kinds.includes("note") && notesPage.memoryPage?.next;
  if (!choices.length && !pageable())
    return show(
      s.name,
      [
        ...warnings,
        note("No records available for this skill."),
        s.kinds.includes("note") && btn("Memory", memory, "spark"),
        s.kinds.some((k) => k !== "note") &&
          btn("Connections", sources, "link"),
      ],
      skillMenu,
    );
  const search = el("input");
  search.placeholder = "Filter sources";
  search.ariaLabel = search.placeholder;
  const list = el("div", null, "skill-list");
  list.append(...choices.map((c) => c.row));
  search.oninput = () => {
    for (const c of choices)
      c.row.hidden = !c.row.textContent
        .toLowerCase()
        .includes(search.value.trim().toLowerCase());
  };
  const review = btn(
    "Review selection",
    async () => {
      const selection = choices.filter((c) => c.check.checked).map((c) => c.id);
      if (!selection.length || selection.length > 6 || !question.value.trim())
        return toast("Enter a question and select 1 to 6 records.");
      const request = {
        skill: s.id,
        question: question.value.trim(),
        selection,
        repo,
      };
      let preview;
      try {
        preview = await api("skillPreview", { request });
      } catch {
        return toast("This source is no longer available. Reopen Skills.");
      }
      const button = btn(
        "Run skill",
        () => runSkill(s, request, preview.digest),
        "spark",
        "primary",
      );
      if (!sheet.open || !question.isConnected) return;
      show(
        "Review data",
        [
          note(preview.model + " · " + preview.provider + " · no tools"),
          preview.version &&
            box("v" + preview.version + " · " + preview.instruction),
          box(preview.question),
          ...preview.records.map((r) =>
            box(
              "[" + r.ref + "] " + r.source + " · " + r.title + "\n" + r.detail,
            ),
          ),
          note(
            "The question and answer stay in this window. They are not saved to chat.",
          ),
          button,
        ],
        draw,
      );
    },
    null,
    "primary",
  );
  const draw = () =>
    show(
      s.name,
      [
        question,
        search,
        note("Select up to 6 records."),
        ...warnings,
        list,
        pageable() &&
          btn(
            "More notes",
            async () => {
              const cursor = notesPage.memoryPage.next;
              const result = await api("snapshot", {
                paged: true,
                before: cursor,
              });
              if (!list.isConnected || cursor !== notesPage.memoryPage.next)
                return;
              notesPage = result;
              addNotes(
                result.memory.filter(
                  (m) => !choices.some((c) => c.id === m.id),
                ),
              );
              list.replaceChildren(...choices.map((c) => c.row));
              search.oninput();
              draw();
            },
            "down",
          ),
        review,
      ],
      skillMenu,
    );
  draw();
}
async function runSkill(s, request, digest) {
  const progress = note("Analyzing selected records…");
  const controller = new AbortController();
  const cancel = btn("Stop", () => controller.abort(), "stop");
  show(s.name, [progress, cancel], null);
  const stop = () => {
    controller.abort();
  };
  sheet.addEventListener("close", stop, { once: true });
  try {
    const result = await api(
      "skillRun",
      { request, digest },
      undefined,
      controller.signal,
    );
    if (!sheet.open || !progress.isConnected) return;
    show(
      s.name,
      [
        formatted(result.text),
        copy(result.text),
        el("strong", "Selected sources"),
        ...result.references.map((r) =>
          note("[" + r.ref + "] " + r.source + " · " + r.title),
        ),
      ],
      skillMenu,
    );
  } catch {
    if (sheet.open && progress.isConnected)
      show(
        s.name,
        [
          note("Run interrupted. Check the sources and model before retrying."),
          btn("Back to skills", skillMenu),
        ],
        skillMenu,
      );
  } finally {
    sheet.removeEventListener("close", stop);
  }
}
function options() {
  show(
    "Chat",
    [
      entry(
        "Chat with memory",
        "The local model uses up to 3 relevant notes and summarizes the chat. You confirm each suggestion.",
        memoryChat,
      ),
      btn(
        "Standard chat",
        () => {
          mode = "";
          close();
          update();
        },
        "chat",
      ),
      hasModule("tools") &&
        btn(
          "Tools",
          () => {
            mode = "tools";
            close();
            update();
          },
          "spark",
        ),
      hasModule("tasks") &&
        btn(
          "Plan a task",
          () => {
            mode = "plan";
            close();
            update();
          },
          "plan",
        ),
      btn("Skills", skillMenu, "spark"),
      hasModule("mcp") && btn("MCP tools", mcpMenu, "link"),
      hasModule("tools") && btn("Permissions", policy, "shield"),
      thread &&
        btn("Rename", () => {
          const input = el("input");
          input.placeholder = "Title";
          input.maxLength = 100;
          show(
            "Title",
            [
              input,
              btn("Save", async () => {
                await api("rename", { id: thread, title: input.value });
                close();
              }),
            ],
            options,
          );
        }),
      thread &&
        btn(
          "Delete chat",
          () =>
            confirmAction("Delete this chat and its history?", async () => {
              await api("delete", { id: thread });
              await openChat();
            }),
          null,
          "danger",
        ),
    ],
    null,
  );
}
function confirmAction(message, fn) {
  show(
    "Confirm action",
    [box(message), btn("Confirm", fn, null, "primary"), btn("Cancel", close)],
    null,
  );
}
const names = {
  create_file: "Local file",
  queue_message: "Message in local outbox",
  current_time: "UTC time",
  calculate: "Calculator",
  done: "Completed",
  pending: "Pending",
  approved: "Approved",
  paused: "Paused",
  cancelled: "Canceled",
  ready: "Ready",
  expired: "Expired",
  denied: "Denied",
  confirmed: "Confirmed",
  revoked: "Revoked",
};
const name = (s) => names[s] || s;
async function policy() {
  const id = await ensure(),
    p = await api("policy", { id }),
    inputs = [];
  const choices = [
    "current_time",
    "calculate",
    "create_file",
    ...(p.repo ? ["queue_message"] : []),
  ].map((tool) => {
    const l = el("label", name(tool)),
      c = el("input");
    c.type = "checkbox";
    c.value = tool;
    c.checked = p.tools.includes(tool);
    inputs.push(c);
    l.prepend(c);
    return l;
  });
  show(
    "Permissions",
    [
      note(
        "Changes revoke pending approvals and invalidate existing plans. Writes require approval.",
      ),
      ...choices,
      btn(
        "Save",
        async () => {
          await api("permissions", {
            id,
            revision: p.revision,
            tools: inputs.filter((c) => c.checked).map((c) => c.value),
          });
          mode = mode || "tools";
          close();
          update();
        },
        null,
        "primary",
      ),
    ],
    options,
  );
}
async function approvals() {
  await refresh();
  show("Approvals", [
    note("Review the content first. Execution is a separate step."),
    ...state.actions.map((a) =>
      entry(a.destination, name(a.state), () => review(a.id)),
    ),
    !state.actions.length && note("No actions to review."),
  ]);
}
async function review(id) {
  const a = await api("review", { id });
  const decision = async (action) => {
    if (action === "execute") await api(action, { id });
    else await api("decide", { id, action, digest: a.digest });
    await refresh();
    await review(id);
  };
  show(
    "Review",
    [
      note(name(a.tool) + " · " + name(a.state)),
      box(a.destination),
      box(a.args?.content ?? a.args?.text ?? "Withdrawn"),
      note("Expires at " + new Date(a.expires).toLocaleString("en-US")),
      a.state === "pending" && btn("Deny", () => decision("deny")),
      a.state === "pending" &&
        btn("Approve", () => decision("approve"), null, "primary"),
      a.state === "approved" && btn("Revoke", () => decision("revoke")),
      a.state === "approved" &&
        btn("Run locally", () => decision("execute"), null, "primary"),
    ],
    approvals,
  );
}
async function tasks() {
  await refresh();
  show("Tasks", [
    btn(
      "New plan",
      async () => {
        await openChat();
        mode = "plan";
        update();
        prompt.focus();
      },
      "plus",
    ),
    ...state.tasks.map((t) => entry(t.goal, name(t.state), () => task(t.id))),
  ]);
}
async function task(id) {
  const t = await api("task", { id }),
    items = [note(name(t.state)), box(t.goal)];
  for (const step of t.steps) {
    items.push(
      box(
        step.position +
          ". " +
          name(step.tool) +
          "\n" +
          describeStep(step) +
          (step.completed ? "\n✓ " + outcome(step) : ""),
      ),
    );
    if (step.action)
      items.push(btn("View action", () => review(step.action), "shield"));
  }
  const run = async (action, single = false) => {
    if (action === "run") await api("run", { id, single });
    else await api("control", { id, action });
    await task(id);
  };
  if (!["done", "cancelled", "unknown", "expired"].includes(t.state)) {
    if (t.state === "paused") items.push(btn("Resume", () => run("resume")));
    else
      items.push(
        btn("Run one step", () => run("run", true)),
        btn("Run plan", () => run("run"), null, "primary"),
        btn("Pause", () => run("pause")),
      );
    items.push(btn("Cancel task", () => run("cancel"), null, "danger"));
  }
  show("Plan", items, tasks);
}
async function memory() {
  await refresh();
  drawMemory();
}
function drawMemory() {
  const input = el("input");
  input.placeholder = "Private note";
  input.value = noteDrafts.get(activeAgent) || "";
  input.oninput = () => noteDrafts.set(activeAgent, input.value);
  input.maxLength = 1000;
  const items = [
    note(
      "Standard chat uses your language and style preferences. With memory on, the local model also receives up to 3 relevant notes.",
    ),
    btn("Chat with memory", memoryChat, "spark"),
    input,
    btn(
      "Save note",
      async () => {
        await api("remember", {
          key: "note.m" + Date.now(),
          value: input.value,
        });
        noteDrafts.delete(activeAgent);
        await refresh(null);
        drawMemory();
      },
      "plus",
    ),
  ];
  const list = el("div");
  list.id = "memoryList";
  items.push(list);
  renderNotes(list);
  show("Memory", items);
}
function renderNotes(list) {
  const items = [];
  const move = async (before) => {
    await refresh(before);
    if (list.isConnected) {
      renderNotes(list);
      sheet.scrollTop = 0;
    }
  };
  if (state.memoryPage?.before)
    items.push(btn("Latest notes", () => move(null), "up"));
  for (const m of state.memory) {
    const change = async (action) => {
      await api("memory", { id: m.id, version: m.version, action });
      await reloadTurns();
      await memory();
    };
    items.push(
      entry(m.value, (m.repo || "Personal") + " · " + name(m.state), () => {
        show(
          "Memory",
          [
            box(m.value),
            note(
              m.origin === "suggestion" && m.reference
                ? "Suggested in chat"
                : m.key,
            ),
            m.key.startsWith("note.") &&
              btn("Edit note", () => {
                const field = el("textarea");
                field.value = m.value;
                field.maxLength = 1000;
                field.ariaLabel = "Note";
                show(
                  "Edit note",
                  [
                    field,
                    note(
                      "A correction withdraws dependent answers. Confirm the new value in Memory.",
                    ),
                    btn("Save correction", async () => {
                      await api("correct", {
                        id: m.id,
                        version: m.version,
                        key: m.key,
                        repo: m.repo,
                        value: field.value,
                        expiresAt: m.expiresAt,
                      });
                      await reloadTurns();
                      await memory();
                    }),
                  ],
                  memory,
                );
              }),
            m.state === "pending" && btn("Dismiss", () => change("reject")),
            ["pending", "contested"].includes(m.state) &&
              btn("Confirm", () => change("confirm")),
            btn(
              "Forget",
              () =>
                confirmAction(
                  "Delete this note and withdraw results that depend on it?",
                  () => change("forget"),
                ),
              null,
              "danger",
            ),
          ],
          memory,
        );
        sheet.dataset.memoryDetail = m.id + "@" + m.version;
      }),
    );
  }
  if (state.memoryPage?.next)
    items.push(btn("Older notes", () => move(state.memoryPage.next), "down"));
  list.replaceChildren(...items);
}
const mcpState = {
  new: "Unchecked",
  ready: "Available",
  offline: "Unavailable",
};
const connectorLine = (c) => [c.account, c.host, c.transport].join(" · ");
async function mcpMenu() {
  const connectors = await api("mcpList");
  show(
    "MCP tools",
    [
      note(
        connectors.length
          ? "Each tool needs permission and runs only on request. Tools cannot see your chats."
          : "No MCP connectors. Configure the mcp list on the host and restart the service.",
      ),
      ...connectors.map((c) =>
        entry(
          c.name,
          [mcpState[c.status], c.enabled + " allowed", connectorLine(c)].join(
            " · ",
          ),
          async () => catalog(await api("mcpView", { id: c.id })),
        ),
      ),
    ],
    menu,
  );
}

async function remoteMCP(title, op, data, next, back) {
  const progress = note(
    op === "mcpDiscover" ? "Loading tools…" : "Checking permission and schema…",
  );
  const controller = new AbortController(),
    stop = () => controller.abort();
  show(title, [progress, btn("Stop", stop, "stop")], null);
  sheet.addEventListener("close", stop, { once: true });
  try {
    const result = await api(op, data, undefined, controller.signal);
    if (sheet.open && progress.isConnected) next(result);
  } catch {
    if (sheet.open && progress.isConnected)
      show(
        title,
        [
          note(
            controller.signal.aborted
              ? "Operation stopped."
              : "Could not finish. Check availability, schema and permissions before retrying.",
          ),
          btn("View connector", back),
        ],
        mcpMenu,
      );
  } finally {
    sheet.removeEventListener("close", stop);
  }
}
function catalog(c) {
  const back = async () => catalog(await api("mcpView", { id: c.id }));
  const items = [
    note(connectorLine(c)),
    note(
      [
        mcpState[c.status],
        c.protocol,
        c.retries ? "Catalog recovered after one retry" : null,
        c.checked &&
          "Last checked · " + new Date(c.checked).toLocaleString("en-US"),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    btn(
      c.checked ? "Refresh tools" : "Discover tools",
      () => remoteMCP(c.name, "mcpDiscover", { id: c.id }, catalog, back),
      "link",
      c.status === "ready" ? "" : "primary",
    ),
  ];
  if (c.status === "ready" && !c.tools.length)
    items.push(note("This connector has no tools."));
  const labels = {
    write: "Blocked · read-only status unknown",
    schema: "Unsupported schema",
  };
  for (const t of c.tools)
    items.push(
      entry(
        t.name,
        (labels[t.blocked] || (t.allowed ? "Allowed" : "Needs permission")) +
          (t.description ? "\n" + t.description : ""),
        () => toolPanel(c, t, back),
      ),
    );
  if (c.enabled)
    items.push(
      btn(
        "Revoke all permissions",
        () =>
          confirmAction(
            "Revoke access to all tools from " + c.name + "?",
            async () => catalog(await api("mcpRevoke", { id: c.id })),
          ),
        null,
        "danger",
      ),
    );
  show(c.name, items, mcpMenu);
}

function toolPanel(c, t, back) {
  const ref = { id: c.id, tool: t.name, review: t.review };
  const info = [
    note(c.name + " · " + c.account + " · " + c.host),
    t.description && box(t.description),
  ];
  if (t.blocked)
    return show(
      t.name,
      [
        ...info,
        note(
          t.blocked === "schema"
            ? "The host does not support this schema."
            : "Only tools marked as read-only are allowed.",
        ),
      ],
      back,
    );
  const schema = el("details");
  schema.append(
    el("summary", "Tool schema"),
    box(JSON.stringify({ input: t.input, output: t.output }, null, 2)),
  );
  const permission = async (allow) => {
    const current = await api("mcpPermit", { ...ref, allow });
    if (!allow) return catalog(current);
    toolPanel(
      current,
      current.tools.find((tool) => tool.name === t.name),
      back,
    );
  };
  if (!t.allowed)
    return show(
      t.name,
      [
        ...info,
        schema,
        note(
          "This permission applies to all paired devices in this profile. Check the provider. The connector declares whether a tool is read-only.",
        ),
        btn(
          "Allow read access",
          () =>
            confirmAction(
              "Allow " +
                t.name +
                " from " +
                c.name +
                " for " +
                c.account +
                "? Schema changes will require new permission.",
              () => permission(true),
            ),
          null,
          "primary",
        ),
      ],
      back,
    );
  const fields = Object.entries(t.input.properties ?? {}).map(([name, s]) => {
    const required = t.input.required?.includes(name);
    const label = el(
      "label",
      name + (required ? " *" : "") + " · " + s.type,
      "mcp-field",
    );
    const values = s.enum ?? (s.type === "boolean" ? [true, false] : null);
    const field = el(
      values
        ? "select"
        : ["array", "object"].includes(s.type)
          ? "textarea"
          : "input",
    );
    field.ariaLabel = name;
    if (values) {
      field.append(new Option("Choose…", ""));
      values.forEach((value, i) =>
        field.append(new Option(String(value), String(i))),
      );
      if (values.includes(s.default))
        field.value = String(values.indexOf(s.default));
    } else if (s.default !== undefined)
      field.value =
        typeof s.default === "string" ? s.default : JSON.stringify(s.default);
    if (s.description) label.append(el("small", s.description));
    if (["array", "object"].includes(s.type)) field.placeholder = "JSON";
    label.append(field);
    return { name, s, field, label, required, values };
  });
  const question = el("textarea"),
    m = picked("chat");
  const canAsk = /^(127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(m.provider);
  question.placeholder = "Optional question for the local model";
  question.ariaLabel = "Question about the result";
  question.rows = 2;
  question.maxLength = 2000;
  const draw = () =>
    show(
      t.name,
      [
        ...info,
        schema,
        ...fields.map((f) => f.label),
        canAsk && question,
        btn(
          "Review request",
          () => {
            const args = Object.create(null);
            for (const { name, s, field, required, values } of fields) {
              if (!field.value && !required) continue;
              if (!field.value)
                return toast("Complete the field " + name + ".");
              try {
                args[name] = values
                  ? values[Number(field.value)]
                  : s.type === "string"
                    ? field.value
                    : JSON.parse(field.value);
              } catch {
                return toast("Check the value for " + name + ".");
              }
            }
            const ask = canAsk && question.value.trim();
            const request = { ...ref, args, ...(ask ? { question: ask } : {}) };
            show(
              "Review request",
              [
                note(
                  c.name + " · " + t.name + " · " + c.account + " · " + c.host,
                ),
                box(JSON.stringify(args, null, 2)),
                ask
                  ? note(
                      "The result will be analyzed by " +
                        m.name +
                        " on the host without tools.",
                    )
                  : note(
                      "The result stays in this window. It will not be sent to the model.",
                    ),
                ask && box(ask),
                btn(
                  "Run tool",
                  () =>
                    remoteMCP(
                      t.name,
                      "mcpCall",
                      request,
                      (result) => {
                        show(
                          "MCP result",
                          [
                            note(
                              c.name +
                                " · " +
                                result.tool +
                                " · " +
                                new Date(result.checked).toLocaleString(
                                  "en-US",
                                ),
                            ),
                            result.retries &&
                              note("Catalog recovered after one retry"),
                            result.answer && formatted(result.answer),
                            result.answer && note("Data received"),
                            box(result.text),
                            copy(result.text),
                            btn("Back to tools", back),
                          ],
                          back,
                        );
                        sheet.dataset.mcpResult = JSON.stringify(ref);
                      },
                      back,
                    ),
                  null,
                  "primary",
                ),
              ],
              draw,
            );
          },
          null,
          "primary",
        ),
        btn("Revoke permission", () => permission(false), null, "danger"),
      ],
      back,
    );
  draw();
}

async function sources() {
  await refresh();
  if (!hasFeeds()) return mcpMenu();
  const items = [
    note(
      "When enabled, the host checks every 5 minutes while running. Two dismissals pause the source.",
    ),
  ];
  if (activeAgent)
    items.unshift(
      box(
        state.agentLabel +
          " · " +
          state.agent.id +
          "\nOnly devices linked to this agent can review its connections. Android alerts are optional on each device.",
      ),
    );
  if (state.connectionError)
    items.push(
      note(
        "The host could not load this agent’s connections. Check the registration and restart the server.",
      ),
    );
  if (hasModule("mcp")) items.push(btn("MCP tools", mcpMenu, "link"));
  for (const s of state.sources) {
    items.push(
      entry(
        s.name + " · " + (s.enabled ? "Stop" : "Enable"),
        s.account +
          " · " +
          (s.kind === "gmail"
            ? "Gmail"
            : s.google
              ? "Google Calendar"
              : "MCP") +
          (s.signingIn
            ? s.google
              ? " · Checking…"
              : " · Check host"
            : s.failed
              ? " · Read failed"
              : s.enabled && s.checked
                ? " · Checked " +
                  new Date(s.checked).toLocaleString("en-US") +
                  (s.retries ? " · Recovered after one retry" : "")
                : ""),
        () =>
          confirmAction(
            (s.enabled ? "Stop access to " : "Allow periodic reads for ") +
              (activeAgent
                ? s.name + " · " + s.account + " in " + state.agentLabel
                : s.account) +
              "?" +
              (activeAgent
                ? s.enabled
                  ? " This removes alerts and suggestions for this source on all linked devices."
                  : " Other devices linked to this agent can read the items too."
                : "") +
              (!s.enabled && s.followUps
                ? " Includes incoming and sent threads from the last 7 days."
                : ""),
            async () => {
              if (!s.enabled && !s.google && s.kind === "gmail")
                show(
                  "Gmail",
                  [
                    note(
                      "Check the host terminal to authorize Google. If a token is already configured, reading starts automatically.",
                    ),
                  ],
                  sources,
                );
              await api("source", { id: s.id, enabled: !s.enabled });
              await sources();
            },
          ),
      ),
    );
    if (activeAgent && s.enabled && android) items.push(notificationButton(s));
    if (s.enabled && s.writer)
      items.push(
        btn(
          s.automatic
            ? "Turn off automatic suggestions"
            : "Enable automatic suggestions",
          () =>
            confirmAction(
              s.automatic
                ? "Delete prepared suggestions for this account?"
                : "Prepare replies to Gmail alerts using " +
                    s.writer +
                    " on the host? The model classifies the subject and message excerpt. Suggestions are temporary and visible on linked devices. No email will be sent.",
              async () => {
                await api("automatic", { id: s.id, enabled: !s.automatic });
                await sources();
              },
            ),
          "spark",
        ),
      );
  }
  if (!state.connectionError) {
    if (wantsCalendar() && !state.sources.some((s) => s.kind === "calendar"))
      items.push(
        box(
          "No calendar configured. Ask the host to add a read-only Calendar connection for this agent.",
        ),
      );
    if (wantsMail() && !state.sources.some((s) => s.kind !== "calendar"))
      items.push(
        box(
          "No inbox configured. Ask the host to add a read-only Gmail connection for this agent.",
        ),
      );
  }
  items.push(
    btn(
      hasBriefing() ? "View briefing" : "View " + feedTitle().toLowerCase(),
      inbox,
      "mail",
    ),
  );
  show("Connections", items);
}
function senderOrTime(s, item) {
  if (s.google && s.kind === "calendar" && item.at !== undefined)
    return new Date(item.at).toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  return (item.direction === "outgoing" ? "To " : "") + item.from;
}
async function inbox(scope) {
  const sectionName =
    scope === "mail"
      ? "Inbox"
      : scope === "calendar"
        ? "Upcoming events"
        : undefined;
  const include = (s) =>
    !sectionName || (scope === "calendar") === (s.kind === "calendar");
  await refresh();
  if (!hasFeeds() && !hasBriefing()) return menu();
  if (!hasFeeds())
    return show("Daily briefing", [
      note("Use confirmed notes to plan your day. No account is connected."),
      btn(
        "Plan my day",
        () => chooseSkill(state.skills.find((s) => s.id === "brief")),
        "plan",
      ),
      btn("Memory", memory, "spark"),
    ]);
  const visible = state.sources.filter(include);
  const items = [
    note(
      "Connected sources · " +
        (state.quiet ? "Quiet hours" : "Up to two alerts per day"),
    ),
  ];
  for (const s of visible.filter((s) => s.enabled && s.failed))
    items.push(note(s.name + " · Connection unavailable"));
  let section = "";
  for (const { source: s, item } of ranked()) {
    if (!include(s)) continue;
    const title = item.alert
      ? "Alerts"
      : item.eligible
        ? "Worth a look"
        : !sectionName && hasBriefing()
          ? "In your briefing"
          : "More updates";
    if (section !== title) {
      items.push(el("strong", title, "digest-title"));
      section = title;
    }
    const b = entry(item.subject, senderOrTime(s, item) + " · " + s.name, () =>
      detail(s, item, sectionName ? () => inbox(scope) : inbox),
    );
    b.append(
      el(
        "small",
        item.reason +
          (item.needsAnswer
            ? " · Your input needed"
            : item.prepared
              ? " · Reply ready"
              : ""),
        "reason",
      ),
    );
    if (item.alert) b.classList.add("priority");
    items.push(b);
  }
  if (!visible.some((s) => s.items.length))
    items.push(
      box(
        !visible.length
          ? "No sources configured for this agent."
          : !visible.some((s) => s.enabled)
            ? "Enable a source in Connections to see updates."
            : visible.some((s) => s.enabled && s.failed)
              ? "Check Connections before relying on these results."
              : scope === "calendar" ||
                  (!sectionName && wantsCalendar() && !wantsMail())
                ? "No upcoming events."
                : scope === "mail" ||
                    (!sectionName && wantsMail() && !wantsCalendar())
                  ? "No unread messages."
                  : "Nothing new. Check connected sources for unread messages or events.",
      ),
    );
  items.push(btn("Connections", sources, "link"));
  show(sectionName ?? feedTitle(), items);
}
function editor(text, caption, choices = []) {
  const edit = el("textarea");
  edit.rows = 4;
  edit.value = text;
  edit.ariaLabel = "Draft";
  edit.placeholder = "Write your reply here";
  const copy = btn(
    "Copy reply",
    async () => {
      if (!edit.value.trim()) return;
      await navigator.clipboard.writeText(edit.value);
      toast("Copied");
    },
    "copy",
  );
  const options = el("div", null, "reply-options");
  const update = () => {
    copy.disabled = !edit.value.trim();
    options.hidden = !choices.length || !!edit.value;
  };
  for (const [label, body] of choices)
    options.append(
      btn(label, () => {
        if (edit.value) return;
        edit.value = body;
        update();
        edit.focus();
      }),
    );
  edit.oninput = update;
  update();
  return [note(caption), options, edit, copy];
}
function reviewEditor(review) {
  if (review?.kind === "draft")
    return editor(
      review.text,
      "Review and edit before copying. HatchAI does not send email.",
    );
  if (review?.kind !== "ask") throw Error("Refresh the briefing");
  const ro = review.language === "ro";
  const prompts = {
    availability: "Are you available?",
    delivery: "Did you send it?",
    decision: "What would you like to agree to or decline?",
    details: "What answer should the recipient receive?",
  };
  const choices =
    review.reason === "availability"
      ? [
          ["Available", ro ? "Da, pot." : "Yes, I'm available."],
          ["Unavailable", ro ? "Din păcate, nu pot." : "I'm not available."],
        ]
      : review.reason === "delivery"
        ? [
            ["Sent", ro ? "Da, am trimis." : "Yes, I sent it."],
            ["Not sent", ro ? "Încă nu am trimis." : "I haven't sent it yet."],
          ]
        : [];
  return [
    el("strong", prompts[review.reason]),
    ...editor(
      "",
      choices.length
        ? "Choose an answer or write your own. Only the edited reply is copied."
        : "Write your answer below. It stays on this device until you copy it.",
      choices,
    ),
  ];
}
function calendarReply(item, reschedule) {
  const subject = "„" + item.subject + "”";
  const text = reschedule
    ? "Hi! Could we find another time for " +
      subject +
      "? What times would work for you?"
    : "Hi! Could you please send me the agenda for " +
      subject +
      " and let me know what to prepare? Thanks!";
  show(
    "Message to organizer",
    editor(
      text,
      "Edit this draft. No message will be sent and the event will stay unchanged.",
    ),
    inbox,
  );
}
async function detail(s, item, back = inbox) {
  const p = {
    id: s.id,
    item: item.id,
    revision: item.revision,
    format: "review",
  };
  Object.assign(state, await api("seen", p));
  update();
  const m = picked("draft"),
    calendar = s.kind === "calendar";
  const items = [
    note(s.name + " · " + item.reason),
    el("strong", item.subject),
    note(senderOrTime(s, item)),
    box(item.text || "No excerpt available"),
  ];
  if (calendar) {
    items.push(
      btn("Request agenda", () => calendarReply(item, false), "mail"),
      btn("Suggest a new time", () => calendarReply(item, true), "plan"),
    );
  } else if (item.prepared) {
    try {
      const cached = await api("prepared", p);
      items.push(
        note("Prepared on host · " + s.writer),
        ...reviewEditor(cached),
      );
    } catch {
      items.push(
        note(
          "This suggestion expired. Reopen the message for the latest information.",
        ),
      );
    }
  }
  if (!calendar)
    items.push(
      btn(
        item.prepared
          ? "Generate another version"
          : item.direction === "outgoing"
            ? "Suggest a follow-up"
            : "Suggest a reply",
        () =>
          confirmAction(
            "Share the subject and excerpt with " +
              m.name +
              " (" +
              m.provider +
              ") to suggest a reply? Any answer you enter stays on this device.",
            async () => {
              show("Drafting", [note("Preparing a suggestion…")], back);
              let draft;
              try {
                draft = await api("draft", p);
              } catch {
                if (sheet.open && $("h2").textContent === "Drafting")
                  show(
                    "Draft unavailable",
                    [
                      note(
                        "Check the model and reopen the message. Content can change between checks.",
                      ),
                      btn("Back to updates", back),
                    ],
                    back,
                  );
                return;
              }
              if (!sheet.open || $("h2").textContent !== "Drafting") return;
              show(
                "Suggested reply",
                [
                  el("strong", item.subject),
                  box(item.text || "No excerpt available"),
                  ...reviewEditor(draft),
                ],
                back,
              );
              sheet.dataset.reply = JSON.stringify(p);
            },
          ),
        "spark",
        "primary",
      ),
    );
  items.push(
    btn(
      "Snooze for an hour",
      async () => {
        await api("later", p);
        await back();
      },
      "sync",
    ),
    btn("Not interested", async () => {
      await api("seen", { ...p, dismiss: true });
      await back();
    }),
  );
  show(calendar ? "Calendar" : "Email", items, back);
  if (!calendar) sheet.dataset.reply = JSON.stringify(p);
}
function theme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector("meta[name=theme-color]").content = dark
    ? "#191a1e"
    : "#ffffff";
}
async function diagnostics() {
  const {
    operations,
    uptimeSeconds,
    hostVersion,
    paused,
    busy: working,
    backup,
    encrypted,
    evaluation: e,
  } = await api("diagnostics");
  if (
    !sheet.open ||
    ($("h2").textContent !== "Settings" &&
      $("h2").textContent !== "Diagnostics")
  )
    return;
  const state = paused ? "Paused" : working ? "Working" : "Online";
  const names = {
    chat: "Chat",
    work: "Tasks & skills",
    mcp: "MCP",
    sources: "Sources",
    drafts: "Drafts",
  };
  const health = el("section", null, "reliability");
  const status = {
    verified: "Restore verified",
    failed: "Backup check failed",
    stale: "Backup check overdue",
    unverified: "No scheduled check yet",
  };
  health.dataset.health = backup.state;
  health.append(el("strong", status[backup.state]));
  if (backup.verified)
    health.append(
      el(
        "small",
        "Last successful drill · " +
          new Date(backup.verified).toLocaleString("en-US"),
      ),
    );
  if (backup.state === "failed")
    health.append(el("small", "Check the backup service on the host."));
  if (backup.state === "unverified")
    health.append(el("small", "This host has no scheduled backup report."));
  if (backup.state === "verified")
    health.append(
      el(
        "small",
        "Isolated profile · " + backup.durationMs + " ms for backup and checks",
      ),
    );
  const transfer = el("section", null, "reliability");
  const labels = {
    received: "Encrypted copy received on PC",
    pending: "Encrypted copy awaiting PC",
    failed: "Encrypted backup failed",
    stale: "Encrypted backup overdue",
    unconfigured: "Encrypted backup not configured",
  };
  transfer.dataset.health =
    encrypted.state === "received"
      ? encrypted.restored
        ? "verified"
        : "pending"
      : encrypted.state;
  transfer.append(el("strong", labels[encrypted.state]));
  if (encrypted.at)
    transfer.append(
      el(
        "small",
        "Encrypted · " + new Date(encrypted.at).toLocaleString("en-US"),
      ),
    );
  if (encrypted.waiting)
    transfer.append(
      el("small", "Awaiting verification · " + encrypted.waiting),
    );
  if (encrypted.at) {
    transfer.append(
      el(
        "small",
        encrypted.received
          ? "Local restore passed on PC"
          : "PC receipt pending",
      ),
      el(
        "small",
        encrypted.retrieved
          ? "Sync confirmed by operator download"
          : "Remote sync unconfirmed",
      ),
      el(
        "small",
        encrypted.restored
          ? "Independent restore verified"
          : "Independent restore unverified",
      ),
    );
    if (!encrypted.restored && encrypted.lastRestoredDay)
      transfer.append(
        el(
          "small",
          "Last verified download · " + encrypted.lastRestoredDay + " UTC",
        ),
      );
  }
  if (encrypted.state === "pending")
    transfer.append(
      el("small", "Keep the PC online with the sync folder mounted."),
    );
  if (["failed", "stale"].includes(encrypted.state))
    transfer.append(el("small", "Check the host backup job and PC sync."));
  const table = el("table", null, "reliability-table");
  const header = table.createTHead().insertRow();
  for (const label of ["Activity", "Total", "Failed", "Recovered", "P95"])
    header.append(el("th", label));
  const body = table.createTBody();
  for (const r of operations) {
    const tr = body.insertRow();
    tr.append(el("th", names[r.group]));
    for (const n of [
      r.total,
      r.failed,
      r.recovered,
      r.p95Ms === null
        ? "—"
        : r.p95Ms >= 1000
          ? (r.p95Ms / 1000).toFixed(1) + "s"
          : r.p95Ms + "ms",
    ])
      tr.append(el("td", String(n)));
  }
  const evaluation = el("section", null, "reliability");
  evaluation.append(
    el("strong", "Alert evaluation · " + e.cases + " examples"),
    el(
      "small",
      e.useful +
        " useful · " +
        e.unnecessary +
        " unnecessary · " +
        e.missed +
        " missed · " +
        e.quiet +
        " correctly quiet",
    ),
    el("small", "Precision " + e.precision + "% · Recall " + e.recall + "%"),
  );
  if (e.limited)
    evaluation.append(
      el(
        "small",
        e.limited +
          " of " +
          e.missed +
          " missed due to the daily limit. Still in the briefing.",
      ),
    );
  show(
    "Diagnostics",
    [
      note(
        state +
          " · Host uptime " +
          Math.floor(uptimeSeconds / 3600) +
          "h " +
          Math.floor((uptimeSeconds % 3600) / 60) +
          "m",
      ),
      ...versions(hostVersion, navigator.userAgent).map((line) => note(line)),
      health,
      transfer,
      table,
      note(
        "Since startup. Failures include interruptions. Recovered reads succeeded after a retry. P95 is the 95th percentile of the last 100 durations per row.",
      ),
      evaluation,
      note(
        "These examples use synthetic data. Your inbox and calendar are excluded.",
      ),
      btn("Refresh", diagnostics),
    ],
    settings,
  );
}
function agentDetails() {
  const agent = state.agent;
  show(
    "Agent profile",
    [
      box(
        (state.agentLabel ? "Template · " : "") +
          agent.name +
          "\n" +
          (agent.revision
            ? agent.id + " · Revision " + agent.revision
            : "Default profile"),
      ),
      state.blockedRun &&
        box(
          "Issue triage · " +
            state.blockedRun.status +
            "\n" +
            state.blockedRun.id +
            "\nNew submissions are blocked. Nothing queued. Check this attempt before retrying.",
        ),
      note(
        "Chat, memory and skills are built in. Each agent has its own journal and permissions.",
      ),
      note(
        agent.modules.length
          ? "Active modules"
          : "No optional modules enabled.",
      ),
      ...agent.modules.map((m) => box(m.name + "\n" + m.description)),
      activeAgent
        ? btn("Workspace", () => openWorkspace(), "workspace")
        : note(
            "Enabling a module does not grant account access. Manage modules on the host.",
          ),
    ],
    settings,
  );
}
function settings() {
  const hour = (key, label) => {
    const s = el("select");
    s.ariaLabel = label;
    for (let i = 0; i < 24; i++)
      s.add(new Option(String(i).padStart(2, "0") + ":00", i));
    s.value = state.hours[key];
    return s;
  };
  const start = hour("start", "Start"),
    end = hour("end", "End"),
    row = el("div", null, "row");
  row.append(start, "–", end);
  show("Settings", [
    btn("Diagnostics", diagnostics, "shield"),
    btn("Agent profile", agentDetails, "spark"),
    state.server &&
      box(
        "Personal Server · " +
          state.server.device +
          "\n" +
          location.host +
          "\nAccess until " +
          new Date(state.server.expires).toLocaleString("en-US"),
      ),
    !activeAgent && hasFeeds() && notificationButton(),
    activeAgent &&
      android &&
      hasFeeds() &&
      btn("Manage alerts by source", sources, "mail"),
    hasFeeds() &&
      android &&
      nativeEnabled &&
      state.notifications &&
      note(
        "Alerts on · Android checks the briefing periodically. Notifications show only the number of updates.",
      ),
    btn(
      "Switch theme",
      () => {
        const dark = !document.documentElement.classList.contains("dark");
        localStorage.theme = dark ? "dark" : "light";
        theme(dark);
      },
      "moon",
    ),
    hasFeeds() &&
      note("Quiet hours on the host. Set identical times to turn them off."),
    hasFeeds() && row,
    hasFeeds() &&
      btn("Save quiet hours", async () => {
        Object.assign(
          state,
          await api("hours", { start: +start.value, end: +end.value }),
        );
        update();
        toast("Saved");
      }),
    btn(
      state.paused ? "Resume activity" : "Pause activity",
      () =>
        confirmAction(
          "This affects the whole profile. Pausing revokes pending approvals.",
          async () => {
            await api("pause", { paused: !state.paused });
            await refresh();
            close();
          },
        ),
      "shield",
    ),
    btn(
      state.server ? "Disconnect device" : "Disconnect phone",
      async () => {
        await api("logout");
        android?.postMessage("disable");
        reset();
      },
      null,
      "danger",
    ),
  ]);
}
for (const [id, symbol, fn] of [
  ["menu", "menu", menu],
  ["new", "new", () => openChat()],
  ["model", "down", models],
  ["plus", "plus", options],
  ["mode", "spark", options],
  ["close", "close", close],
  ["back", "back", menu],
]) {
  const b = $("#" + id);
  b.append(icon(symbol));
  b.onclick = guard(fn);
}
theme(
  localStorage.theme
    ? localStorage.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches,
);
$("#rememberLabel").hidden = location.protocol !== "https:";
let syncing = false,
  offline = false,
  lastRevision;
async function sync() {
  if (
    !state?.server ||
    !token ||
    document.hidden ||
    syncing ||
    busy ||
    requesting
  )
    return;
  syncing = true;
  const previous = state,
    id = thread;
  const changed = () =>
    previous !== state || id !== thread || busy || requesting;
  try {
    const { revision, unavailable } = await api("sync");
    if (unavailable && !changed()) {
      await activateAgent("default");
      document.getElementById("agentWizard")?.close();
      toast("Agent unavailable. Opened the default profile.");
      return;
    }
    if (offline) {
      offline = false;
      sidebar();
      toast("Reconnected");
    }
    if (changed() || revision === lastRevision) return;
    const next = reconcile(
      previous,
      await api("snapshot", pageRequest(previous)),
    );
    if (changed()) return;
    const exists = id && next.threads.some((t) => t.id === id);
    const turns = exists
      ? (await api("history", { references: true, id })).turns
      : [];
    if (changed()) return;
    const mcpResult = sheet.dataset.mcpResult;
    if (sheet.open && mcpResult) {
      const ref = JSON.parse(mcpResult);
      const current = await api("mcpView", { id: ref.id }).catch(() => null);
      if (changed()) return;
      if (
        sheet.dataset.mcpResult === mcpResult &&
        (next.paused ||
          !current?.tools.some(
            (t) => t.name === ref.tool && t.allowed && t.review === ref.review,
          ))
      ) {
        close();
        panel.replaceChildren();
        toast("Tool access changed.");
      }
    }
    const ref = sheet.dataset.reply && JSON.parse(sheet.dataset.reply);
    if (
      sheet.open &&
      ref &&
      !next.sources.some(
        (s) =>
          s.id === ref.id &&
          s.enabled &&
          s.items.some((i) => i.id === ref.item && i.revision === ref.revision),
      )
    ) {
      close();
      panel.replaceChildren();
      toast("Message changed. Reopen the briefing.");
    }
    const withdrawn = previous.sources.some(
      (s) =>
        s.enabled &&
        !next.sources.some(
          (n) => n.id === s.id && n.enabled && (!s.automatic || n.automatic),
        ),
    );
    if (
      withdrawn &&
      sheet.open &&
      [
        "Daily briefing",
        "Upcoming events",
        "Inbox",
        "Mail and events",
        "Connections",
        "Calendar",
        "Email",
        "Suggested reply",
        "Message to organizer",
        "Drafting",
        "Confirm action",
      ].includes($("h2").textContent)
    ) {
      close();
      panel.replaceChildren();
      toast("Source access changed.");
    }
    state = next;
    if (
      sheet.open &&
      (previous.memory.length !== next.memory.length ||
        next.memory.some((m, i) => m !== previous.memory[i]) ||
        next.memoryPage?.next !== previous.memoryPage?.next)
    ) {
      const list = $("#memoryList");
      if (list) renderNotes(list);
      else if (
        sheet.dataset.memoryDetail &&
        !next.memory.some(
          (m) => m.id + "@" + m.version === sheet.dataset.memoryDetail,
        )
      )
        drawMemory();
    }
    if (previous.agent.revision !== next.agent.revision) {
      close();
      panel.replaceChildren();
      document.getElementById("agentWizard")?.close();
      rebuildNavigation();
      if (!id) renderTurns([]);
      toast("Agent modules updated.");
    }
    const { contextTurn, pendingNote } = sheet.dataset;
    if (
      sheet.open &&
      ((contextTurn &&
        !turns.some((t) => t.id === contextTurn && t.status === "done")) ||
        (pendingNote &&
          ![...next.memory, ...turns.flatMap((t) => t.notes || [])].some(
            (m) =>
              m.id + "@" + m.version === pendingNote && m.state === "pending",
          )))
    ) {
      close();
      panel.replaceChildren();
      toast("Memory updated.");
    }
    if (id) {
      if (!exists) {
        thread = undefined;
        mode = "";
        close();
        toast("This chat was deleted on another device.");
      }
      const top = chat.scrollTop,
        follow = chat.scrollHeight - top - chat.clientHeight < 90;
      renderTurns(turns);
      if (!follow) chat.scrollTop = top;
    }
    if (!picked(mode === "plan" ? "plan" : "chat")) model = "auto";
    update();
    if (sheet.open) $("#historySearch")?.dispatchEvent(new Event("input"));
    lastRevision = revision;
  } catch {
    if (changed()) return;
    if (!offline && token) {
      offline = true;
      sidebar();
      toast("Server unavailable. Retrying automatically.");
    }
  } finally {
    syncing = false;
  }
}
setInterval(sync, 3000);
document.addEventListener("visibilitychange", sync);
window.addEventListener("online", sync);
if (token) guard(boot)();
else if (location.protocol === "https:")
  api("resume")
    .then(({ session }) => {
      token = sessionStorage.hatch = session;
      return boot();
    })
    .catch(() => {});
setInterval(async () => {
  if (
    token &&
    state &&
    hasFeeds() &&
    !state.server &&
    !document.hidden &&
    !busy
  )
    try {
      Object.assign(state, await api("briefing"));
      update();
    } catch {}
}, 30000);
