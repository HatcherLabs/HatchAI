import { describeStep, outcome } from "./steps.js";
const $ = (q) => document.querySelector(q),
  chat = $("#chat"),
  prompt = $("#prompt"),
  sheet = $("#sheet"),
  panel = $("#body"),
  send = $("#send");
const paths = {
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
  nativeEnabled = false,
  openDigest = false;
function onAndroid(message) {
  if (message === "open") {
    openDigest = true;
    if (state && token && !busy) {
      openDigest = false;
      return inbox();
    }
    return;
  }
  if (message === "allowed" && token) {
    return api("notifications", { enabled: true }).then(({ key }) => {
      state.notifications = true;
      android.postMessage(key);
    });
  }
  if (message === "denied") {
    nativeEnabled = false;
    return toast("Permite notificările în setările Android.");
  }
  if (message === "off" || message === "on") {
    nativeEnabled = message === "on";
    if (sheet.open && $("h2").textContent === "Setări" && state) settings();
  }
}
window.addEventListener("message", (e) => {
  if (e.data !== "HatchAlerts" || !e.ports[0] || e.source) return;
  android = e.ports[0];
  android.onmessage = (event) => guard(() => onAndroid(event.data))();
});
function notificationButton() {
  if (!android) return null;
  const enabled = nativeEnabled && state.notifications;
  return btn(
    enabled ? "Oprește notificările Android" : "Activează notificările Android",
    async () => {
      if (!enabled) {
        if (state.paused) return toast("Reia activitatea înainte de activare.");
        android.postMessage("request");
        return;
      }
      await api("notifications", { enabled: false });
      state.notifications = false;
      android.postMessage("disable");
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
      toast("Operația nu a reușit. Verifică gazda, permisiunile și modelul.");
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
  delete sheet.dataset.mcpResult;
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
  location.reload();
}
async function api(op, p = {}, stream, signal) {
  const res = await fetch("/api", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({ op, p, model }),
    signal,
  });
  if (res.status === 401 && op !== "pair" && op !== "resume") {
    reset();
    throw Error();
  }
  if (!res.ok) throw Error();
  if (!stream) return res.json();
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
function sidebar() {
  if (!state.server) return;
  const side = $("#sidebar");
  if (side.hidden) {
    side.hidden = false;
    side.querySelector("nav").append(
      btn("Conversație nouă", () => openChat(), "new"),
      btn("Istoric și căutare", menu, "chat"),
      btn("Rezumatul zilei", inbox, "mail"),
      btn("Skills", skillMenu, "spark"),
      btn("Sarcini", tasks, "plan"),
      btn("Aprobări", approvals, "shield"),
      btn("Memorie", memory, "spark"),
      btn("Conexiuni", sources, "link"),
      btn("Setări", settings, "more"),
    );
  }
  $("#connection").textContent = offline
    ? "Se reia conexiunea…"
    : "Server personal · " + state.server.device;
  $("#recent").replaceChildren(
    ...state.threads.map((t) =>
      btn(
        t.title || "Conversație nouă",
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
      (model === "auto" && state.models.length > 1 ? "Auto · " : "") + m.name,
    ),
    icon("down"),
  );
  $("#mode").textContent =
    mode === "plan"
      ? "Plan activ"
      : mode === "tools"
        ? "Instrumente active"
        : mode === "memory"
          ? "Memorie activă"
          : "Instrumente";
  $("#mode").classList.toggle("on", !!mode);
  send.replaceChildren(icon(busy ? "stop" : "up"));
  send.ariaLabel = busy ? "Oprește" : "Trimite";
  for (const e of [$("#model"), $("#menu"), $("#new"), $("#plus"), $("#mode")])
    e.disabled = busy || requesting;
  const pending = state.actions.filter((a) => a.state === "pending").length,
    n = alerts().length;
  $("#notice").replaceChildren();
  if (!busy) {
    if (state.paused)
      $("#notice").append(btn("Activitate suspendată", settings, "shield"));
    else if (pending)
      $("#notice").append(btn("De aprobat · " + pending, approvals, "shield"));
    else if (n) {
      const { source, item } = alerts()[0];
      const message =
        source.kind === "calendar"
          ? item.reason
          : item.kind === "followup"
            ? "Revino asupra mesajului"
            : item.prepared
              ? "Răspuns pregătit"
              : "Pregătește un răspuns";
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
async function refresh() {
  state = await api("snapshot");
  update();
}
async function boot() {
  await refresh();
  $("#gate").hidden = true;
  $("#app").hidden = false;
  await openChat();
  if (!state.notifications && nativeEnabled) android?.postMessage("disable");
  if (openDigest) {
    openDigest = false;
    await inbox();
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
    return toast("Verifică adresa și codul de asociere.");
  }
  await boot();
});
function copy(text) {
  return btn(
    "Copiază",
    async () => {
      await navigator.clipboard.writeText(text);
      toast("Copiat");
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
  if (state.paused) return toast("Reia activitatea pentru a folosi memoria.");
  if (!/^(127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(picked("chat").provider))
    return toast("Alege un model local pe gazdă pentru chat cu memorie.");
  mode = "memory";
  close();
  update();
  prompt.focus();
}
async function reloadTurns() {
  await refresh();
  if (thread) renderTurns((await api("history", { id: thread })).turns);
}
function memoryInfo(turn) {
  const c = turn.context;
  if (!c?.memory) return;
  const suggestion = state.memory.find((m) => m.id === c.suggestion);
  if (suggestion?.state === "pending") {
    chat.append(
      btn(
        "Verifică propunerea",
        async () => {
          await refresh();
          const m = state.memory.find(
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
              action === "confirm" ? "Notiță confirmată" : "Propunere respinsă",
            );
          };
          show(
            "Propunere de memorare",
            [
              note("Din mesajul tău · " + (m.repo || "Personal")),
              box(m.value),
              note(
                "După confirmare, notița devine disponibilă și în alte conversații din acest profil sau proiect.",
              ),
              btn("Confirmă notița", () => decide("confirm"), null, "primary"),
              btn("Respinge", () => decide("reject")),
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
        (c.sources.length === 1 ? "notiță" : "notițe") +
        (c.summary.length ? " · rezumat" : ""),
      async () => {
        await refresh();
        const turns = (await api("history", { id: thread })).turns;
        const current = turns.find((t) => t.id === turn.id)?.context;
        if (!current) return renderTurns(turns);
        const items = [
          note(
            "Modelul a primit " +
              current.recent.length +
              " schimburi recente din această conversație.",
          ),
        ];
        for (const ref of [...current.preferences, ...current.sources]) {
          const m = state.memory.find(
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
                  (m.key.startsWith("note.") ? "Notiță" : m.key) +
                  " · v" +
                  m.version,
              ),
              box(m.value),
            );
        }
        if (current.summary.length)
          items.push(note("Mesaje folosite în rezumat"));
        for (const id of current.summary) {
          const pair = turns.find((p) => p.id === id && p.status === "done");
          if (pair)
            items.push(
              box(pair.prompt.slice(0, 180) + "\n" + pair.answer.slice(0, 180)),
            );
        }
        show(
          "Contextul răspunsului",
          [...items, btn("Gestionează memoria", memory, "spark")],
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
  const turns = id ? (await api("history", { id })).turns : [];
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
    actions.append(
      btn("Vezi rezumatul zilei", inbox, "mail"),
      btn(
        "Organizează o sarcină",
        () => {
          mode = "plan";
          update();
          compose("");
        },
        "plan",
      ),
      btn("Ajută-mă să scriu", () => compose("Ajută-mă să scriu "), "spark"),
    );
    area.append(logo, el("h1", "Cum te pot ajuta?"), actions);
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
            cancelled: "Generare oprită",
            withdrawn: "Răspuns retras",
            running: "În curs",
          }[t.status] || "Răspuns indisponibil",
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
  if (text === "/memorie") {
    prompt.value = "";
    resize();
    return memoryChat();
  }
  if (text === "/mcp") {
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
      return toast("Pentru acest furnizor, începe o conversație nouă.");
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
  } catch {
    if (mode === "plan") {
      toast("Plan respins. Verifică permisiunile și modelul.");
    } else toast("Generarea s-a oprit. Poți încerca din nou.");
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
    "Automat",
    ["chat", "plan", "draft"]
      .map(
        (role, i) =>
          ["Chat", "Plan", "Ciorne"][i] +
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
    "Alege modelul",
    [
      note("Conversațiile rămân legate de furnizorul inițial."),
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
  search.placeholder = "Caută în conversații";
  search.ariaLabel = search.placeholder;
  const draw = (s = "", ids = []) => {
    list.replaceChildren(
      ...state.threads
        .filter(
          (t) => !s || ids.includes(t.id) || t.title?.toLowerCase().includes(s),
        )
        .map((t) =>
          btn(t.title || "Conversație nouă", () => openChat(t.id), "chat"),
        ),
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
    [
      btn("Conversație nouă", () => openChat(), "new"),
      btn("Rezumatul zilei", inbox, "mail"),
      btn("Skills", skillMenu, "spark"),
      btn("Sarcini", tasks, "plan"),
      btn("Aprobări", approvals, "shield"),
      btn("Memorie", memory, "spark"),
      btn("Conexiuni", sources, "link"),
      btn("Setări", settings, "more"),
      search,
      list,
    ],
    null,
  );
}
async function skillMenu() {
  await refresh();
  if (state.paused) return toast("Reia activitatea pentru a folosi skills.");
  const m = picked("chat");
  if (!/^(127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(m.provider)) {
    return show(
      "Skills",
      [
        note("Alege un model local pe gazdă pentru a folosi surse private."),
        btn("Alege modelul", models, "spark"),
      ],
      menu,
    );
  }
  show(
    "Skills",
    [
      note(
        "Alege ce vrei să faci. Verifici datele înainte să ajungă la modelul de pe gazdă.",
      ),
      ...state.skills.map((s) =>
        entry(s.name, s.description, () => chooseSkill(s)),
      ),
    ],
    menu,
  );
}
function chooseSkill(s) {
  const repo = state.threads.find((t) => t.id === thread)?.repo || undefined;
  const question = el("textarea");
  question.ariaLabel = "Întrebare pentru skill";
  question.value = prompt.value.trim().slice(0, 2000);
  question.maxLength = 2000;
  question.placeholder = "Ce vrei să afli?";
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
  if (s.kinds.includes("note"))
    for (const n of state.memory) {
      if (
        n.state === "confirmed" &&
        n.key?.startsWith("note.") &&
        (!n.repo || n.repo === repo)
      )
        add(n.id, n.key, n.value.slice(0, 120));
    }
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
      warnings.push(note(src.name + " · Date indisponibile"));
      continue;
    }
    for (const i of src.items)
      add(i.id, i.subject, src.name + " · " + senderOrTime(src, i));
  }
  if (!choices.length)
    return show(
      s.name,
      [
        ...warnings,
        note("Nicio înregistrare disponibilă pentru acest skill."),
        s.kinds.includes("note") && btn("Memorie", memory, "spark"),
        s.kinds.some((k) => k !== "note") && btn("Conexiuni", sources, "link"),
      ],
      skillMenu,
    );
  const search = el("input");
  search.placeholder = "Filtrează sursele";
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
    "Verifică selecția",
    async () => {
      const selection = choices.filter((c) => c.check.checked).map((c) => c.id);
      if (!selection.length || selection.length > 6 || !question.value.trim())
        return toast("Scrie întrebarea și alege între 1 și 6 înregistrări.");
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
        return toast("Sursa nu mai este disponibilă. Redeschide Skills.");
      }
      const button = btn(
        "Rulează skill-ul",
        () => runSkill(s, request, preview.digest),
        "spark",
        "primary",
      );
      if (!sheet.open || !question.isConnected) return;
      show(
        "Verifică datele",
        [
          note(
            preview.model + " · " + preview.provider + " · fără instrumente",
          ),
          box(preview.question),
          ...preview.records.map((r) =>
            box(
              "[" + r.ref + "] " + r.source + " · " + r.title + "\n" + r.detail,
            ),
          ),
          note(
            "Întrebarea și răspunsul rămân în această fereastră. Nu se salvează în conversație.",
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
        note("Selectează până la 6 înregistrări."),
        ...warnings,
        list,
        review,
      ],
      skillMenu,
    );
  draw();
}
async function runSkill(s, request, digest) {
  const progress = note("Analizez înregistrările selectate…");
  const controller = new AbortController();
  const cancel = btn("Oprește", () => controller.abort(), "stop");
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
        el("strong", "Surse selectate"),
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
          note(
            "Rulare întreruptă. Verifică sursele și modelul înainte de a reîncerca.",
          ),
          btn("Revino la skills", skillMenu),
        ],
        skillMenu,
      );
  } finally {
    sheet.removeEventListener("close", stop);
  }
}
function options() {
  show(
    "Conversație",
    [
      entry(
        "Chat cu memorie",
        "Modelul local folosește până la 3 notițe relevante și rezumă conversația. Tu confirmi propunerile.",
        memoryChat,
      ),
      btn(
        "Chat simplu",
        () => {
          mode = "";
          close();
          update();
        },
        "chat",
      ),
      btn(
        "Instrumente",
        () => {
          mode = "tools";
          close();
          update();
        },
        "spark",
      ),
      btn(
        "Planifică o sarcină",
        () => {
          mode = "plan";
          close();
          update();
        },
        "plan",
      ),
      btn("Skills", skillMenu, "spark"),
      btn("Instrumente MCP", mcpMenu, "link"),
      btn("Permisiuni", policy, "shield"),
      thread &&
        btn("Redenumește", () => {
          const input = el("input");
          input.placeholder = "Titlu";
          input.maxLength = 100;
          show(
            "Titlu",
            [
              input,
              btn("Salvează", async () => {
                await api("rename", { id: thread, title: input.value });
                close();
              }),
            ],
            options,
          );
        }),
      thread &&
        btn(
          "Șterge conversația",
          () =>
            confirmAction(
              "Ștergi această conversație și istoricul ei?",
              async () => {
                await api("delete", { id: thread });
                await openChat();
              },
            ),
          null,
          "danger",
        ),
    ],
    null,
  );
}
function confirmAction(message, fn) {
  show(
    "Confirmare",
    [
      box(message),
      btn("Confirmă", fn, null, "primary"),
      btn("Anulează", close),
    ],
    null,
  );
}
const names = {
  create_file: "Fișier local",
  queue_message: "Mesaj în coada locală",
  current_time: "Ora UTC",
  calculate: "Calculator",
  done: "Finalizat",
  pending: "În așteptare",
  approved: "Aprobat",
  paused: "Suspendat",
  cancelled: "Anulat",
  ready: "Pregătit",
  expired: "Expirat",
  denied: "Refuzat",
  confirmed: "Confirmat",
  revoked: "Revocat",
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
    "Permisiuni",
    [
      note(
        "Modificările revocă aprobările deschise și planurile vechi. Scrierile necesită aprobare.",
      ),
      ...choices,
      btn(
        "Salvează",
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
  show("Aprobări", [
    note("Verifică întâi conținutul. Execuția este un pas separat."),
    ...state.actions.map((a) =>
      entry(a.destination, name(a.state), () => review(a.id)),
    ),
    !state.actions.length && note("Nu ai acțiuni de verificat."),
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
    "Revizuire",
    [
      note(name(a.tool) + " · " + name(a.state)),
      box(a.destination),
      box(a.args?.content ?? a.args?.text ?? "Retras"),
      note("Expiră la " + new Date(a.expires).toLocaleString("ro")),
      a.state === "pending" && btn("Refuză", () => decision("deny")),
      a.state === "pending" &&
        btn("Aprobă", () => decision("approve"), null, "primary"),
      a.state === "approved" && btn("Revocă", () => decision("revoke")),
      a.state === "approved" &&
        btn("Execută local", () => decision("execute"), null, "primary"),
    ],
    approvals,
  );
}
async function tasks() {
  await refresh();
  show("Sarcini", [
    btn(
      "Plan nou",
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
      items.push(btn("Vezi acțiunea", () => review(step.action), "shield"));
  }
  const run = async (action, single = false) => {
    if (action === "run") await api("run", { id, single });
    else await api("control", { id, action });
    await task(id);
  };
  if (!["done", "cancelled", "unknown", "expired"].includes(t.state)) {
    if (t.state === "paused") items.push(btn("Reia", () => run("resume")));
    else
      items.push(
        btn("Rulează un pas", () => run("run", true)),
        btn("Rulează planul", () => run("run"), null, "primary"),
        btn("Suspendă", () => run("pause")),
      );
    items.push(btn("Anulează sarcina", () => run("cancel"), null, "danger"));
  }
  show("Plan", items, tasks);
}
async function memory() {
  await refresh();
  const input = el("input");
  input.placeholder = "Notiță privată";
  input.maxLength = 1000;
  const items = [
    note(
      "Chatul simplu folosește doar preferințele de limbă și stil. Cu memoria activă, modelul local primește automat până la 3 notițe relevante.",
    ),
    btn("Chat cu memorie", memoryChat, "spark"),
    input,
    btn(
      "Salvează notița",
      async () => {
        await api("remember", {
          key: "note.m" + Date.now(),
          value: input.value,
        });
        await memory();
      },
      "plus",
    ),
  ];
  for (const m of state.memory) {
    const change = async (action) => {
      await api("memory", { id: m.id, version: m.version, action });
      await reloadTurns();
      await memory();
    };
    items.push(
      entry(m.value, (m.repo || "Personal") + " · " + name(m.state), () =>
        show(
          "Memorie",
          [
            box(m.value),
            note(
              m.origin === "suggestion" && m.reference
                ? "Propusă din conversație"
                : m.key,
            ),
            m.state === "pending" && btn("Respinge", () => change("reject")),
            ["pending", "contested"].includes(m.state) &&
              btn("Confirmă", () => change("confirm")),
            btn(
              "Uită",
              () =>
                confirmAction(
                  "Ștergi această notiță și retragi rezultatele dependente?",
                  () => change("forget"),
                ),
              null,
              "danger",
            ),
          ],
          memory,
        ),
      ),
    );
  }
  show("Memorie", items);
}
const mcpState = {
  new: "Neverificat",
  ready: "Disponibil",
  offline: "Indisponibil",
};
const connectorLine = (c) => [c.account, c.host, c.transport].join(" · ");
async function mcpMenu() {
  const connectors = await api("mcpList");
  show(
    "Instrumente MCP",
    [
      note(
        connectors.length
          ? "Fiecare instrument cere permisiune. Rulează doar la cererea ta, fără acces la conversații."
          : "Nu există conectori MCP. Configurează lista mcp pe gazdă, apoi repornește serviciul.",
      ),
      ...connectors.map((c) =>
        entry(
          c.name,
          [mcpState[c.status], c.enabled + " permise", connectorLine(c)].join(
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
    op === "mcpDiscover"
      ? "Citesc lista de instrumente…"
      : "Verific permisiunea și schema înainte de rulare…",
  );
  const controller = new AbortController(),
    stop = () => controller.abort();
  show(title, [progress, btn("Oprește", stop, "stop")], null);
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
              ? "Operație oprită."
              : "Nu am putut finaliza operația. Verifică disponibilitatea, schema și permisiunile înainte de o nouă încercare.",
          ),
          btn("Vezi conectorul", back),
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
        c.retries ? "Catalog recuperat după o reîncercare" : null,
        c.checked &&
          "Ultima verificare · " + new Date(c.checked).toLocaleString("ro-RO"),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    btn(
      c.checked ? "Actualizează instrumentele" : "Descoperă instrumentele",
      () => remoteMCP(c.name, "mcpDiscover", { id: c.id }, catalog, back),
      "link",
      c.status === "ready" ? "" : "primary",
    ),
  ];
  if (c.status === "ready" && !c.tools.length)
    items.push(note("Conectorul nu oferă instrumente."));
  const labels = {
    write: "Blocat · fără garanție de citire",
    schema: "Schemă incompatibilă",
  };
  for (const t of c.tools)
    items.push(
      entry(
        t.name,
        (labels[t.blocked] || (t.allowed ? "Permis" : "Necesită acord")) +
          (t.description ? "\n" + t.description : ""),
        () => toolPanel(c, t, back),
      ),
    );
  if (c.enabled)
    items.push(
      btn(
        "Revocă toate permisiunile",
        () =>
          confirmAction(
            "Oprești accesul la toate instrumentele din " + c.name + "?",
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
            ? "Schema nu este acceptată de gazdă."
            : "Sunt permise doar instrumentele declarate pentru citire.",
        ),
      ],
      back,
    );
  const schema = el("details");
  schema.append(
    el("summary", "Schema instrumentului"),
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
          "Permisiunea se aplică acestui profil, inclusiv dispozitivelor asociate. Verifică furnizorul. Declarația de citire vine de la conector.",
        ),
        btn(
          "Permite citirea",
          () =>
            confirmAction(
              "Permiți " +
                t.name +
                " din " +
                c.name +
                " pentru " +
                c.account +
                "? Schimbările de schemă vor cere un nou acord.",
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
      field.append(new Option("Alege…", ""));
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
  question.placeholder = "Întrebare opțională pentru modelul local";
  question.ariaLabel = "Întrebare despre rezultat";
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
          "Verifică cererea",
          () => {
            const args = Object.create(null);
            for (const { name, s, field, required, values } of fields) {
              if (!field.value && !required) continue;
              if (!field.value)
                return toast("Completează câmpul " + name + ".");
              try {
                args[name] = values
                  ? values[Number(field.value)]
                  : s.type === "string"
                    ? field.value
                    : JSON.parse(field.value);
              } catch {
                return toast("Verifică valoarea pentru " + name + ".");
              }
            }
            const ask = canAsk && question.value.trim();
            const request = { ...ref, args, ...(ask ? { question: ask } : {}) };
            show(
              "Verifică cererea",
              [
                note(
                  c.name + " · " + t.name + " · " + c.account + " · " + c.host,
                ),
                box(JSON.stringify(args, null, 2)),
                ask
                  ? note(
                      "Rezultatul va fi analizat de " +
                        m.name +
                        " pe gazdă, fără instrumente.",
                    )
                  : note(
                      "Rezultatul rămâne în această fereastră. Nu ajunge la model.",
                    ),
                ask && box(ask),
                btn(
                  "Rulează instrumentul",
                  () =>
                    remoteMCP(
                      t.name,
                      "mcpCall",
                      request,
                      (result) => {
                        show(
                          "Rezultat MCP",
                          [
                            note(
                              c.name +
                                " · " +
                                result.tool +
                                " · " +
                                new Date(result.checked).toLocaleString(
                                  "ro-RO",
                                ),
                            ),
                            result.retries &&
                              note("Catalog recuperat după o reîncercare"),
                            result.answer && formatted(result.answer),
                            result.answer && note("Date primite"),
                            box(result.text),
                            copy(result.text),
                            btn("Revino la instrumente", back),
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
        btn("Revocă permisiunea", () => permission(false), null, "danger"),
      ],
      back,
    );
  draw();
}

async function sources() {
  await refresh();
  const items = [
    note(
      "Activarea permite citirea automată la fiecare 5 minute, cât timp gazda rulează. Două respingeri suspendă sursa.",
    ),
  ];
  items.push(btn("Instrumente MCP", mcpMenu, "link"));
  for (const s of state.sources) {
    items.push(
      entry(
        s.name + " · " + (s.enabled ? "Oprește" : "Activează"),
        s.account +
          " · " +
          (s.kind === "gmail"
            ? "Gmail"
            : s.google
              ? "Google Calendar"
              : "MCP") +
          (s.signingIn
            ? s.google
              ? " · Se verifică…"
              : " · Verifică gazda"
            : s.failed
              ? " · Citire eșuată"
              : s.enabled && s.checked
                ? " · Verificat " +
                  new Date(s.checked).toLocaleString("ro-RO") +
                  (s.retries ? " · Recuperat după o reîncercare" : "")
                : ""),
        () =>
          confirmAction(
            (s.enabled
              ? "Oprești accesul la "
              : "Permiți citirea periodică pentru ") +
              s.account +
              "?" +
              (!s.enabled && s.followUps
                ? " Include firele primite și trimise în ultimele 7 zile."
                : ""),
            async () => {
              if (!s.enabled && !s.google && s.kind === "gmail")
                show(
                  "Gmail",
                  [
                    note(
                      "Verifică terminalul gazdei pentru autorizarea Google. Dacă ai configurat deja un token, citirea începe automat.",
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
    if (s.enabled && s.writer)
      items.push(
        btn(
          s.automatic
            ? "Oprește sugestiile automate"
            : "Activează sugestiile automate",
          () =>
            confirmAction(
              s.automatic
                ? "Ștergi sugestiile pregătite pentru acest cont?"
                : "Pregătesc răspunsuri pentru alertele Gmail folosind " +
                    s.writer +
                    " pe gazdă. Modelul primește expeditorul, subiectul și fragmentul mesajului. Sugestiile sunt temporare și vizibile pe dispozitivele asociate. Nu trimit emailuri.",
              async () => {
                await api("automatic", { id: s.id, enabled: !s.automatic });
                await sources();
              },
            ),
          "spark",
        ),
      );
  }
  if (!state.sources.length)
    items.push(
      box(
        "Adaugă Gmail, Google Calendar sau un server MCP în configurația gazdei. Cheile rămân pe gazdă.",
      ),
    );
  items.push(btn("Vezi rezumatul", inbox, "mail"));
  show("Conexiuni", items);
}
function senderOrTime(s, item) {
  if (s.google && s.kind === "calendar" && item.at !== undefined)
    return new Date(item.at).toLocaleString("ro-RO", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  return (item.direction === "outgoing" ? "Către " : "") + item.from;
}
async function inbox() {
  await refresh();
  const items = [
    note(
      "Surse conectate · " +
        (state.quiet ? "Ore de liniște" : "Cel mult două alerte pe zi"),
    ),
  ];
  for (const s of state.sources.filter((s) => s.enabled && s.failed))
    items.push(note(s.name + " · Conexiune indisponibilă"));
  let section = "";
  for (const { source: s, item } of ranked()) {
    const title = item.alert
      ? "Alerte"
      : item.eligible
        ? "Merită atenție"
        : "În rezumat";
    if (section !== title) {
      items.push(el("strong", title, "digest-title"));
      section = title;
    }
    const b = entry(item.subject, senderOrTime(s, item) + " · " + s.name, () =>
      detail(s, item),
    );
    b.append(
      el(
        "small",
        item.reason + (item.prepared ? " · Răspuns pregătit" : ""),
        "reason",
      ),
    );
    if (item.alert) b.classList.add("priority");
    items.push(b);
  }
  if (!state.sources.some((s) => s.items.length))
    items.push(
      box(
        "Nu ai noutăți. Verifică sursele conectate pentru mesaje necitite sau evenimente.",
      ),
    );
  items.push(btn("Conexiuni", sources, "link"));
  show("Rezumatul zilei", items);
}
function editor(text, caption) {
  const edit = el("textarea");
  edit.rows = 6;
  edit.value = text;
  edit.ariaLabel = "Ciornă";
  return [
    note(caption),
    edit,
    btn(
      "Copiază răspunsul",
      async () => {
        await navigator.clipboard.writeText(edit.value);
        toast("Copiat");
      },
      "copy",
    ),
  ];
}
function calendarReply(item, reschedule) {
  const subject = "„" + item.subject + "”";
  const text = reschedule
    ? "Bună! Putem găsi o altă oră pentru " +
      subject +
      "? Ce variante ți-ar conveni?"
    : "Bună! Îmi poți trimite, te rog, agenda pentru " +
      subject +
      " și ce ar trebui să pregătesc? Mulțumesc!";
  show(
    "Mesaj pentru organizator",
    editor(
      text,
      "Text editabil. Nu trimite un mesaj și nu modifică evenimentul.",
    ),
    inbox,
  );
}
async function detail(s, item) {
  const p = { id: s.id, item: item.id, revision: item.revision };
  Object.assign(state, await api("seen", p));
  update();
  const m = picked("draft"),
    calendar = s.kind === "calendar";
  const items = [
    note(s.name + " · " + item.reason),
    el("strong", item.subject),
    note(senderOrTime(s, item)),
    box(item.text || "Fără fragment disponibil"),
  ];
  if (calendar) {
    items.push(
      btn("Cere agenda", () => calendarReply(item, false), "mail"),
      btn("Propune reprogramarea", () => calendarReply(item, true), "plan"),
    );
  } else if (item.prepared) {
    try {
      const cached = await api("prepared", p);
      items.push(
        el("strong", "Răspuns sugerat"),
        ...editor(
          cached,
          "Pregătit pe gazdă · " +
            s.writer +
            ". Verifică textul înainte de copiere.",
        ),
      );
    } catch {
      items.push(
        note("Sugestia a expirat. Redeschide mesajul pentru datele actuale."),
      );
    }
  }
  if (!calendar)
    items.push(
      btn(
        item.prepared
          ? "Generează altă variantă"
          : item.direction === "outgoing"
            ? "Sugerează o revenire"
            : "Sugerează un răspuns",
        () =>
          confirmAction(
            "Trimiți adresa, subiectul și fragmentul către " +
              m.name +
              " (" +
              m.provider +
              ") pentru redactare?",
            async () => {
              show("Redactare", [note("Pregătesc o sugestie…")], inbox);
              let draft;
              try {
                draft = await api("draft", p);
              } catch {
                if (sheet.open && $("h2").textContent === "Redactare")
                  show(
                    "Ciornă indisponibilă",
                    [
                      note(
                        "Verifică modelul și redeschide mesajul. Conținutul se poate schimba între verificări.",
                      ),
                      btn("Revino la rezumat", inbox),
                    ],
                    inbox,
                  );
                return;
              }
              if (!sheet.open || $("h2").textContent !== "Redactare") return;
              show(
                "Răspuns sugerat",
                editor(
                  draft,
                  "Revizuiește textul. HatchAI nu trimite emailuri.",
                ),
                inbox,
              );
            },
          ),
        "spark",
        "primary",
      ),
    );
  items.push(
    btn(
      "Amână o oră",
      async () => {
        await api("later", p);
        await inbox();
      },
      "sync",
    ),
    btn("Nu mă interesează", async () => {
      await api("seen", { ...p, dismiss: true });
      await inbox();
    }),
  );
  show(calendar ? "Calendar" : "Email", items, inbox);
}
function theme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector("meta[name=theme-color]").content = dark
    ? "#191a1e"
    : "#ffffff";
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
  const start = hour("start", "Început"),
    end = hour("end", "Sfârșit"),
    row = el("div", null, "row");
  row.append(start, "–", end);
  show("Setări", [
    state.server &&
      box(
        "Server personal · " +
          state.server.device +
          "\n" +
          location.host +
          "\nAcces până la " +
          new Date(state.server.expires).toLocaleString("ro-RO"),
      ),
    notificationButton(),
    android &&
      nativeEnabled &&
      state.notifications &&
      note(
        "Alerte active · Android verifică periodic rezumatul. Doar numărul de noutăți apare în notificare.",
      ),
    btn(
      "Schimbă tema",
      () => {
        const dark = !document.documentElement.classList.contains("dark");
        localStorage.theme = dark ? "dark" : "light";
        theme(dark);
      },
      "moon",
    ),
    note("Ore de liniște pe gazdă. Orele identice dezactivează intervalul."),
    row,
    btn("Salvează intervalul", async () => {
      Object.assign(
        state,
        await api("hours", { start: +start.value, end: +end.value }),
      );
      update();
      toast("Salvat");
    }),
    btn(
      state.paused ? "Reia activitatea" : "Suspendă activitatea",
      () =>
        confirmAction(
          "Modifici starea întregului profil. Pauza revocă aprobările deschise.",
          async () => {
            await api("pause", { paused: !state.paused });
            await refresh();
            close();
          },
        ),
      "shield",
    ),
    btn(
      state.server ? "Deconectează dispozitivul" : "Deconectează telefonul",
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
    const { revision } = await api("sync");
    if (offline) {
      offline = false;
      sidebar();
      toast("Conexiune restabilită");
    }
    if (changed() || revision === lastRevision) return;
    const next = await api("snapshot");
    if (changed()) return;
    const exists = id && next.threads.some((t) => t.id === id);
    const turns = exists ? (await api("history", { id })).turns : [];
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
        toast("Accesul la instrument s-a schimbat.");
      }
    }
    state = next;
    const { contextTurn, pendingNote } = sheet.dataset;
    if (
      sheet.open &&
      ((contextTurn &&
        !turns.some((t) => t.id === contextTurn && t.status === "done")) ||
        (pendingNote &&
          !next.memory.some(
            (m) =>
              m.id + "@" + m.version === pendingNote && m.state === "pending",
          )))
    ) {
      close();
      panel.replaceChildren();
      toast("Memoria a fost actualizată.");
    }
    if (id) {
      if (!exists) {
        thread = undefined;
        mode = "";
        close();
        toast("Conversația a fost ștearsă pe alt dispozitiv.");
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
    if (!offline && token) {
      offline = true;
      sidebar();
      toast("Server indisponibil. Reîncerc automat.");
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
  if (token && state && !state.server && !document.hidden && !busy)
    try {
      Object.assign(state, await api("briefing"));
      update();
    } catch {}
}, 30000);
