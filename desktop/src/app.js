import { pageRequest, reconcile } from "../../packages/ui/memory-page.js";
const agentDrafts = new Map();
import { excerpts } from "../../packages/ui/excerpts.js";
import { workspace, shortcuts } from "../../packages/ui/workspace.js";
import { skillEditor } from "../../packages/ui/skill-editor.js";
import { agents as openAgents } from "../../packages/ui/agents.js";
let activeAgent = sessionStorage.getItem("hatchAgent") || null,
  agentEpoch = 0;
import { describeStep, outcome } from "../../packages/ui/steps.js";
import {
  createElement,
  LayoutDashboard,
  Users,
  PanelLeft,
  SquarePen,
  Search,
  Brain,
  Inbox,
  Activity,
  ClipboardList,
  Settings2,
  ShieldCheck,
  ClipboardCheck,
  ListChecks,
  NotebookPen,
  Sun,
  Moon,
  ArrowUp,
  Paperclip,
  Ellipsis,
  ChevronDown,
  Square,
  ArrowLeft,
  BookOpen,
  CircleCheck,
  X,
  Folder,
  Trash2,
  Pencil,
  Copy,
  Check,
  SlidersHorizontal,
  CalendarClock,
  WandSparkles,
  LockKeyhole,
  FileText,
  Plus,
  Laptop,
  Monitor,
  Globe,
  ArrowRight,
  PanelLeftOpen,
  Play,
  Pause,
  ChevronRight,
  MessageSquare,
  ListTodo,
  Clock,
  Settings,
  RotateCcw,
  Lightbulb,
  PenLine,
  CodeXml,
  Languages,
} from "lucide";
import { marked } from "marked";
import purify from "dompurify";
const icons = {
  LayoutDashboard,
  Users,
  PanelLeft,
  SquarePen,
  Search,
  Brain,
  Inbox,
  Activity,
  ClipboardList,
  Settings2,
  ShieldCheck,
  ClipboardCheck,
  ListChecks,
  NotebookPen,
  Sun,
  Moon,
  ArrowUp,
  Paperclip,
  Ellipsis,
  ChevronDown,
  Square,
  ArrowLeft,
  BookOpen,
  CircleCheck,
  X,
  Folder,
  Trash2,
  Pencil,
  Copy,
  Check,
  SlidersHorizontal,
  CalendarClock,
  WandSparkles,
  LockKeyhole,
  FileText,
  Plus,
  Laptop,
  Monitor,
  Globe,
  ArrowRight,
  PanelLeftOpen,
  Play,
  Pause,
  ChevronRight,
  MessageSquare,
  ListTodo,
  Clock,
  Settings,
  RotateCcw,
  Lightbulb,
  PenLine,
  CodeXml,
  Languages,
};
const $ = (q) => document.querySelector(q),
  act = (name) => $('[data-act="' + name + '"]');
const icon = (name) => createElement(icons[name]);
const modal = $("#modal"),
  input = $("#prompt"),
  feed = $("#messages"),
  page = $("#page"),
  send = $("#send");
function el(tag, cls = "", value = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = value;
  return node;
}
function row(...children) {
  const x = el("div", "row");
  x.append(...children);
  return x;
}
const p = (t) => el("p", "dim", t);
let timer;
function toast(message) {
  clearTimeout(timer);
  const n = $("#toast");
  n.hidden = false;
  n.textContent = message;
  timer = setTimeout(() => (n.hidden = true), 4500);
}
function explain(error) {
  const message = error.message || String(error);
  const errors = {
    "Invalid task plan or step reference":
      "The model proposed an invalid plan. Rephrase your goal.",
    "Model request interrupted or unreachable":
      "The model is not responding. Check the address and connection.",
    "Invalid memory key or value":
      "Use a short title without spaces and a value of up to 1,000 characters.",
    "Unsupported memory key":
      "Use unaccented letters, digits and hyphens in the short title.",
    "Local model failed to start":
      "The local model failed to start. Check the model files.",
    "Port 58206 is busy":
      "The local model port is busy. Close the CLI session and try again.",
    "Set a valid HATCH_MODEL or --model": "Enter the model name.",
    "Configure a model first": "Configure a model in settings.",
    "Expected owner/repository": "Use the owner/project format.",
    "Invalid text": "Complete the required fields.",
    "Tool permission denied or paused": "Tools are paused or unavailable.",
    "Expected HTTPS or loopback HTTP without URL credentials or query":
      "Use HTTPS or a local HTTP address without keys or query parameters.",
  };
  return Object.hasOwn(errors, message) ? errors[message] : message;
}
function report(err) {
  const message = explain(err);
  if (modal.open) {
    modal.querySelector(".error")?.remove();
    modal.append(el("p", "error", message));
  } else toast(message);
}
function safe(fn) {
  return async (event) => {
    try {
      await fn(event);
    } catch (err) {
      report(err);
    }
  };
}
function button(label, fn, cls = "", symbol) {
  const b = el("button", cls, label);
  if (symbol) b.prepend(icon(symbol));
  b.onclick = safe(fn);
  return b;
}
function ib(label, fn, symbol) {
  const b = button("", fn, "", symbol);
  b.title = label;
  b.setAttribute("aria-label", label);
  b.dataset.i = symbol;
  return b;
}
function item(label, sub, fn, symbol, badge) {
  const b = button("", fn, "item", symbol);
  const s = el("span");
  s.append(el("strong", "", label));
  if (sub) s.append(el("small", "", sub));
  b.append(s);
  if (badge) b.append(el("span", "badge", badge));
  b.append(icon("ChevronRight"));
  return b;
}
function actions(...items) {
  const a = el("div", "actions");
  a.append(...items);
  return a;
}
function dialog(title, ...nodes) {
  modal.replaceChildren(
    row(
      el("h2", "", title),
      ib("Close", () => modal.close(), "X"),
    ),
    ...nodes.filter(Boolean),
  );
  modal.setAttribute("aria-label", title);
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function field(name, value = "", type = "text") {
  const label = el("label", "", name),
    f = el(type === "textarea" ? "textarea" : "input");
  if (type === "textarea") f.rows = 4;
  else f.type = type;
  f.value = value;
  label.append(f);
  return { label, f };
}
function select(name, choices, value) {
  const label = el("label", "", name),
    f = el("select");
  for (const [k, v] of Object.entries(choices)) f.add(new Option(v, k));
  f.value = value;
  label.append(f);
  return { label, f };
}
function confirmDo(title, message, fn, label = "Confirm") {
  dialog(
    title,
    el("p", "", message),
    actions(
      button("Back", () => modal.close()),
      button(
        label,
        async () => {
          await fn();
          modal.close();
        },
        "danger",
      ),
    ),
  );
}
async function call(method, args = {}, agent = activeAgent) {
  const epoch = agentEpoch;
  const res = await window.hatch.request(method, args, agent);
  if (epoch !== agentEpoch) throw Error("Agent changed");
  if (res.error) throw Error(res.error);
  return res.data;
}
const names = {
  ready: "Ready",
  waiting: "Pending",
  done: "Completed",
  approved: "Approved",
  paused: "Paused",
  pending: "Needs review",
  expired: "Expired",
  cancelled: "Canceled",
  revoked: "Revoked",
  blocked: "Blocked",
  denied: "Denied",
  unknown: "Uncertain",
  active: "Active",
  draft: "Draft",
  stopped: "Stopped",
  confirmed: "Confirmed",
  contested: "Disputed",
  create_file: "Create file",
  queue_message: "Local message",
  calculate: "Calculator",
  current_time: "UTC time",
  draft_issues: "Issue draft",
  "reply.language": "Reply language",
  "reply.style": "Reply style",
  ro: "Romanian",
  en: "English",
  standard: "Standard",
  brief: "Brief",
};
const nameOf = (s) => (Object.hasOwn(names, s) ? names[s] : s);
const when = (s) =>
  new Date(s).toLocaleString("en-US", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
let state,
  config,
  thread = null,
  view = "chat",
  busy = false,
  mode = "chat",
  tools = false,
  memoryChat = false,
  attachment = null,
  live = null,
  compatible = true,
  searchGeneration = 0;
const drafts = new Map();
const titleOf = (t) => t.title || t.repo || "New chat";
const current = () => state.threads.find((t) => t.id === thread);
function runtime() {
  $("#modelName").textContent = config.managed
    ? "Qwen3 · 0.6B"
    : config.model || "Choose a model";
  const status = $("#status");
  status.textContent = config.managed
    ? {
        loading: "Loading model…",
        ready: "Local model running",
        offline: "Model stopped",
      }[config.status] || "Local model"
    : config.model
      ? "Configured model"
      : "No model";
  status.className = config.managed ? config.status : "";
  const local =
    config.managed ||
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(config.baseURL);
  $("#privacy").replaceChildren(
    icon(local ? "ShieldCheck" : "Globe"),
    document.createTextNode(
      !config.model
        ? "Configure a model to get started"
        : local
          ? "Chats stay on this device"
          : "Messages are sent to " + new URL(config.baseURL).hostname,
    ),
  );
}
function theme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  localStorage.theme = dark ? "dark" : "light";
  act("theme").replaceChildren(icon(dark ? "Sun" : "Moon"));
  call("theme", { dark }).catch(report);
}
const hasModule = (id) => state?.agent.modules.some((m) => m.id === id);
function myAgents() {
  ensureFree();
  modal.close();
  return openAgents({
    api: call,
    current: activeAgent || "default",
    local: true,
    dirty: !!attachment,
    activate: async (id) => {
      const next = id === "default" ? null : id;
      const snapshot = await call("snapshot", { paged: true }, next);
      const settings = await call("settings", {}, next);
      ensureFree();
      drafts.set(thread, input.value);
      agentDrafts.set(activeAgent, { thread, drafts: new Map(drafts) });
      agentEpoch++;
      activeAgent = next;
      state = snapshot;
      config = settings;
      searchGeneration++;
      thread = null;
      drafts.clear();
      input.value = "";
      page.replaceChildren();
      modal.replaceChildren();
      runtime();
      if (next) sessionStorage.setItem("hatchAgent", next);
      else sessionStorage.removeItem("hatchAgent");
      const restored = agentDrafts.get(next);
      for (const [key, value] of restored?.drafts || []) drafts.set(key, value);
      await openChat(
        restored?.drafts.get(restored.thread) &&
          snapshot.threads.some((t) => t.id === restored.thread)
          ? restored.thread
          : null,
      );
      input.value = restored?.drafts.get(restored.thread) || "";
      update();
    },
  });
}
async function openWorkspace(screen) {
  ensureFree();
  modal.close();
  await refresh();
  const go = (k) => () => showPage(k);
  workspace({
    state,
    screen,
    api: call,
    editable: !!activeAgent,
    actions: {
      activity: go("activity"),
      memory: go("memory"),
      tasks: go("tasks"),
      approvals: go("approvals"),
      skills: skillsMenu,
      skill: chooseSkill,
    },
    refresh: async (changed) => {
      if (!changed) return sidebar();
      await refresh();
      if (!hasModule("tools")) tools = false;
      if (mode === "plan" && !hasModule("tasks")) mode = "chat";
      if (
        (view === "tasks" && !hasModule("tasks")) ||
        (view === "approvals" && !hasModule("tools"))
      ) {
        view = "chat";
        page.hidden = true;
        $("#chat").hidden = false;
      }
      if (view === "chat") await history();
      update();
    },
  });
}
function sidebar() {
  const entries = shortcuts(state);
  $("#moduleNav").replaceChildren(
    ...entries.map((w) =>
      button(w.name, () => openWorkspace(w.id), "", "WandSparkles"),
    ),
  );
  $("#suggestions")
    .querySelectorAll(".specialty")
    .forEach((el) => el.remove());
  for (const w of entries.reverse()) {
    const skill = state.skills.find((s) => s.id === w.skill);
    if (skill)
      $("#suggestions").prepend(
        button(
          skill.name,
          () => chooseSkill(skill),
          "specialty",
          "WandSparkles",
        ),
      );
  }
  act("math").hidden = !hasModule("tools");
  act("ideas").hidden = act("translate").hidden = !!entries.length;
  act("approvals").hidden = !hasModule("tools");
  act("tasks").hidden = act("plan").hidden = !hasModule("tasks");
  $("#start h1").textContent = state.agentLabel || "How can I help?";
  act("settings").children[1].firstChild.textContent =
    state.agentLabel || "Local profile";
  const list = $("#threads");
  list.replaceChildren();
  for (const t of state.threads) {
    const b = button(titleOf(t), () => openChat(t.id));
    b.title = titleOf(t);
    const r = el(
      "div",
      "thread" + (view === "chat" && t.id === thread ? " selected" : ""),
    );
    r.append(
      b,
      ib("Options for " + titleOf(t), () => options(t), "Ellipsis"),
    );
    list.append(r);
  }
  if (!list.children.length) list.append(p("Your chats will appear here."));
  const tasks = state.tasks.filter((t) =>
    ["ready", "waiting", "blocked"].includes(t.state),
  ).length;
  const count = state.actions.filter((t) =>
    ["pending", "approved"].includes(t.state),
  ).length;
  $("#count").textContent = count || "";
  $("#taskCount").textContent = tasks || "";
  document
    .querySelectorAll("nav button")
    .forEach((b) => b.classList.toggle("active", b.dataset.act === view));
  act("options").hidden = view !== "chat";
}
async function refresh(before) {
  const prior = state;
  state = reconcile(prior, await call("snapshot", pageRequest(prior, before)));
  sidebar();
  if (view !== "chat") renderPage();
}
function update() {
  $("#suggestions").hidden = mode === "plan";
  send.disabled = busy ? false : !input.value.trim() || !compatible;
  send.title = busy ? "Stop" : "Send";
  send.setAttribute("aria-label", send.title);
  send.replaceChildren(icon(busy ? "Square" : "ArrowUp"));
  input.placeholder = !compatible
    ? "Start a new chat to switch models."
    : mode === "plan"
      ? "Describe your goal…"
      : "Message HatchAI…";
  act("tools").setAttribute("aria-pressed", tools || memoryChat);
  act("tools").querySelector("span").textContent = memoryChat
    ? "Memory on"
    : hasModule("tools")
      ? "Tools"
      : "Memory";
  act("plan").setAttribute("aria-pressed", mode === "plan");
  act("tools").disabled = busy || mode === "plan";
  act("plan").disabled = busy;
  act("attach").disabled = busy || mode === "plan";
}
function attachmentChip(file) {
  attachment = file;
  const chip = $("#fileChip");
  chip.replaceChildren();
  if (file) chip.append(button(file.name, () => attachmentChip(null), "", "X"));
}
function ensureFree() {
  if (busy) throw Error("Stop generation to switch chats.");
}
function bottom() {
  feed.scrollTop = feed.scrollHeight;
}
function markup(target, text) {
  const html = marked.parse(text, { async: false });
  const fragment = purify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "em",
      "s",
      "blockquote",
      "pre",
      "code",
      "h1",
      "h2",
      "h3",
      "h4",
      "ul",
      "ol",
      "li",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "hr",
    ],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
  });
  target.replaceChildren(fragment);
}
function appendUser(text) {
  $(".stream").append(el("div", "user", text));
}
function assistant(text, loading = false) {
  const box = el("div", "assistant"),
    answer = el("div", "answer"),
    body = el("div");
  const logo = el("img");
  logo.src = "mark.svg";
  logo.alt = "HatchAI";
  if (loading) body.textContent = "…";
  else markup(body, text);
  answer.append(body);
  box.append(logo, answer);
  $(".stream").append(box);
  if (!loading) {
    answer.append(
      ib(
        "Copy reply",
        async () => {
          await navigator.clipboard.writeText(text);
          toast("Answer copied");
        },
        "Copy",
      ),
    );
    for (const block of body.querySelectorAll("pre code")) {
      block.parentElement.before(
        button(
          "Copy code",
          async () => {
            await navigator.clipboard.writeText(block.textContent);
            toast("Code copied");
          },
          "dim",
          "Copy",
        ),
      );
    }
  }
  return body;
}
async function history() {
  feed.replaceChildren(el("div", "stream"));
  const turns = thread
    ? (await call("history", { id: thread, references: true })).turns
    : [];
  compatible = !thread || (await call("match", { id: thread }));
  $("#chat").classList.toggle("fresh", !turns.length);
  for (const t of turns) {
    appendUser(t.prompt);
    if (t.status === "done") {
      assistant(t.answer);
      if (t.context?.memory) {
        const c = t.context,
          proposal = (t.notes || state.memory).find(
            (m) => m.id === c.suggestion && m.state === "pending",
          );
        const info = row(
          button(
            "Context · " +
              c.sources.length +
              (c.sources.length === 1 ? " note" : " notes"),
            () => {
              const notes = [...c.preferences, ...c.sources]
                .map((ref) =>
                  (t.notes || state.memory).find(
                    (n) => n.id === ref.id && n.version === ref.version,
                  ),
                )
                .filter(Boolean);
              dialog(
                "Answer context",
                p(
                  c.recent.length +
                    " recent exchanges · " +
                    c.summary.length +
                    " in summary",
                ),
                ...notes.map((n) => el("div", "evidence", n.value)),
                ...excerpts(c, turns).map((text) => p(text)),
              );
            },
            "",
            "Brain",
          ),
        );
        if (proposal)
          info.append(
            button(
              "Review suggestion",
              () => memoryDetail(proposal),
              "outline",
            ),
          );
        $(".stream").append(info);
      }
    } else {
      const msg = {
        withdrawn: "Answer withdrawn after a memory change.",
        running: "Generating response.",
        cancelled: "Generation stopped.",
        failed: "No complete answer received.",
        timeout: "Request timed out.",
      }[t.status];
      const r = row(p(msg || t.status));
      if (t.status === "running")
        r.append(
          button("Stop", () =>
            confirmDo(
              "Stop generation?",
              "Check whether another window is still processing this message.",
              async () => {
                await call("recover", { id: thread, turn: t.id });
                await history();
              },
            ),
          ),
        );
      else if (t.status !== "withdrawn")
        r.append(
          button(
            "Try again",
            () => {
              input.value = t.prompt;
              update();
              input.focus();
            },
            "",
            "RotateCcw",
          ),
        );
      $(".stream").append(r);
    }
  }
  if (
    thread &&
    state.actions.some(
      (a) => a.thread === thread && ["pending", "approved"].includes(a.state),
    )
  )
    $(".stream").append(
      button("View approvals", () => showPage("approvals"), "outline", "Inbox"),
    );
  update();
  bottom();
}
async function openChat(id = null) {
  ensureFree();
  modal.close();
  if (thread !== id || !id) {
    drafts.set(thread, input.value);
    input.value = id ? drafts.get(id) || "" : "";
    tools = false;
    memoryChat = false;
    mode = "chat";
    attachmentChip(null);
  }
  thread = id;
  view = "chat";
  page.hidden = true;
  $("#chat").hidden = false;
  sidebar();
  await history();
  input.focus();
}
async function ensureThread(repo) {
  if (!config.model) {
    settings();
    throw Error("Choose a model for this chat.");
  }
  if (!thread) {
    thread = await call("create", { repo });
    await refresh();
  }
  return thread;
}
async function submit() {
  if (busy) {
    await call("stop");
    return;
  }
  const text = input.value.trim();
  if (!text || !compatible) return;
  const prompt = attachment
    ? text + "\n\n[" + attachment.name + "]\n" + attachment.content
    : text;
  const plan = mode === "plan";
  if (prompt.length > (plan ? 2000 : 12000))
    throw Error("Message exceeds the character limit.");
  if (!config.model) {
    settings();
    return;
  }
  busy = true;
  update();
  let result;
  try {
    const id = await ensureThread();
    input.value = "";
    drafts.delete(id);
    attachmentChip(null);
    $("#chat").classList.remove("fresh");
    appendUser(prompt);
    live = assistant("", true);
    bottom();
    result = await call(plan ? "plan" : "send", {
      id,
      text: prompt,
      tools,
      memory: memoryChat && !plan,
    });
  } catch (err) {
    if (
      plan ||
      !live ||
      err.message.startsWith("Model context limit reached.")
    ) {
      input.value = prompt;
    }
    if (!/cancelled|aborted/i.test(err.message)) toast(explain(err));
  } finally {
    busy = false;
    live = null;
    mode = "chat";
    update();
    await refresh();
    await history();
    input.focus();
  }
  if (plan && result) {
    showPage("tasks");
    await taskDetail(result.id);
  }
}
window.hatch.listen((event) => {
  if (event.type === "runtime" && config) {
    config.status = event.status;
    runtime();
  }
  if (!live || event.type !== "text") return;
  const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 70;
  if (!live.dataset.started) {
    live.textContent = "";
    live.dataset.started = "yes";
    live.className = "streaming";
  }
  live.append(document.createTextNode(event.delta));
  if (follow) bottom();
});
function options(t = current()) {
  const nodes = [];
  if (t) {
    nodes.push(
      item(
        "Rename",
        titleOf(t),
        () => {
          const title = field("Title", titleOf(t));
          title.f.maxLength = 100;
          dialog(
            "Rename",
            title.label,
            actions(
              button(
                "Save",
                async () => {
                  await call("rename", { id: t.id, title: title.f.value });
                  await refresh();
                  modal.close();
                },
                "primary",
              ),
            ),
          );
          title.f.select();
        },
        "Pencil",
      ),
      hasModule("tools") &&
        item("Permissions", t.repo, () => policy(t.id), "SlidersHorizontal"),
      item(
        "Delete chat",
        "This includes related tasks and approvals.",
        () =>
          confirmDo(
            "Delete chat?",
            titleOf(t),
            async () => {
              ensureFree();
              await call("delete", { id: t.id });
              drafts.delete(t.id);
              await refresh();
              if (t.id === thread) await openChat();
            },
            "Delete",
          ),
        "Trash2",
      ),
    );
  }
  nodes.push(
    item(
      "Project chat",
      "Start a new chat linked to a repository.",
      () => {
        const repo = field("Project", "");
        repo.f.placeholder = "owner/project";
        dialog(
          "Project chat",
          repo.label,
          actions(
            button(
              "Create",
              async () => {
                ensureFree();
                const id = await call("create", { repo: repo.f.value.trim() });
                await refresh();
                await openChat(id);
              },
              "primary",
            ),
          ),
        );
      },
      "Folder",
    ),
    item("Settings", "Model and connection", settings, "Settings"),
  );
  dialog("Options", ...nodes);
}
async function search() {
  const term = field("Search titles and messages");
  const list = el("div");
  async function find() {
    const q = term.f.value.trim().toLowerCase(),
      seq = ++searchGeneration;
    const ids = q ? await call("search", { query: q }) : [];
    if (seq !== searchGeneration) return;
    list.replaceChildren();
    for (const t of state.threads.filter(
      (t) => titleOf(t).toLowerCase().includes(q) || ids.includes(t.id),
    ))
      list.append(
        item(
          titleOf(t),
          when(t.updated),
          () => openChat(t.id),
          "MessageSquare",
        ),
      );
    if (!list.children.length) list.append(p("No chats found."));
  }
  term.f.oninput = safe(find);
  dialog("Search chats", term.label, list);
  term.f.focus();
  await find();
}
function settings() {
  const versions = () =>
    button("Diagnostics", () =>
      dialog(
        "Diagnostics",
        p("Windows client · " + (config.clientVersion || "Unavailable")),
        p("Local engine · " + HATCH_ENGINE_VERSION),
        button("Back", settings),
      ),
    );
  if (activeAgent)
    return dialog(
      "Agent settings",
      p(state.agentLabel + " · Template · " + state.agent.name),
      p("Model · " + config.model),
      versions(),
      p(state.agent.modules.map((m) => m.name).join(", ") || "Core only"),
      button("My agents", myAgents),
    );
  const url = field(
      "API endpoint",
      config.managed ? "http://127.0.0.1:8080/v1" : config.baseURL,
    ),
    model = field("Model name", config.managed ? "" : config.model),
    key = field("Optional API key", "", "password");
  key.f.autocomplete = "off";
  const save = async (local) => {
    ensureFree();
    config = await call("configure", {
      local,
      baseURL: url.f.value,
      model: model.f.value,
      key: key.f.value,
    });
    runtime();
    modal.close();
    if (view === "chat") await history();
    toast("Settings saved.");
  };
  const nodes = [];
  if (config.local)
    nodes.push(
      item(
        "Qwen3 · 0.6B",
        "Run locally on this device.",
        () => save(true),
        "Laptop",
        config.managed ? "Selected" : "",
      ),
    );
  nodes.push(
    p(
      "To use another model, enter the details of a Chat Completions service. Messages will be sent to the selected address.",
    ),
    url.label,
    model.label,
    key.label,
    p(
      "The key is used only for this session. Saving an empty field removes the key.",
    ),
    actions(button("Save connection", () => save(false), "primary")),
    versions(),
  );
  dialog("Model and connection", ...nodes);
}
async function policy(id) {
  const pol = await call("policy", { id });
  const checks = [
    "current_time",
    "calculate",
    "create_file",
    ...(pol.repo ? ["queue_message"] : []),
  ].map((tool) => {
    const label = el("label", "", nameOf(tool)),
      f = el("input");
    f.type = "checkbox";
    f.checked = pol.tools.includes(tool);
    label.prepend(f);
    return { tool, label, f };
  });
  dialog(
    "Permissions",
    p(
      "Changes revoke pending approvals and invalidate existing plans. Files and messages require separate approval.",
    ),
    ...checks.map((x) => x.label),
    actions(
      button(
        "Save",
        async () => {
          ensureFree();
          await call("permissions", {
            id,
            revision: pol.revision,
            tools: checks.filter((c) => c.f.checked).map((c) => c.tool),
          });
          await refresh();
          modal.close();
          if (thread === id) {
            memoryChat = false;
            tools = true;
            update();
          }
          toast("Permissions updated.");
        },
        "primary",
      ),
    ),
  );
}
function toolMenu() {
  if (mode === "plan") return;
  dialog(
    hasModule("tools") ? "Tools" : "Memory",
    hasModule("tools") &&
      p(
        "Chat permissions apply when tools are enabled. Plans use the permitted list directly.",
      ),
    item(
      memoryChat ? "Turn off memory" : "Chat with memory",
      "The local model receives up to 3 relevant notes and a summary of long chats. You confirm each suggestion.",
      () => {
        if (
          !memoryChat &&
          !config.managed &&
          !/^https?:\/\/(127\.0\.0\.1|\[::1\])[:/]/.test(config.baseURL)
        )
          return toast("Choose a local model.");
        memoryChat = !memoryChat;
        tools = false;
        update();
        modal.close();
        input.focus();
      },
      "Brain",
    ),
    hasModule("tools") &&
      item(
        tools ? "Disable tools" : "Enable tools",
        "UTC time and the calculator are allowed by default.",
        () => {
          memoryChat = false;
          tools = !tools;
          update();
          modal.close();
          input.focus();
        },
        "SlidersHorizontal",
      ),
    hasModule("tools") &&
      item(
        "Edit permissions",
        "For this chat",
        async () => policy(await ensureThread()),
        "ShieldCheck",
      ),
  );
}
const memoryName = (m) => nameOf(m.key).replace(/^note\./, "");
function memoryForm(m) {
  const kind = select(
    "Type",
    {
      "reply.language": "Reply language",
      "reply.style": "Reply style",
      note: "Local note",
    },
    m?.key?.startsWith("note.") || !m ? "note" : m.key,
  );
  kind.f.disabled = !!m;
  const key = field("Short title", m?.key?.slice(5) || "");
  key.f.placeholder = "project";
  key.f.disabled = !!m;
  const value = field("Note", m?.value || "");
  value.f.maxLength = 1000;
  const lang = select(
    "Language",
    { ro: "Romanian", en: "English" },
    m?.value === "ro" ? "ro" : "en",
  );
  const style = select(
    "Style",
    { brief: "Brief", standard: "Standard" },
    m?.value === "brief" ? "brief" : "standard",
  );
  const repo = field("Optional project", m?.repo || "");
  repo.f.disabled = !!m;
  function fields() {
    key.label.hidden = value.label.hidden = kind.f.value !== "note";
    lang.label.hidden = kind.f.value !== "reply.language";
    style.label.hidden = kind.f.value !== "reply.style";
  }
  kind.f.onchange = fields;
  fields();
  dialog(
    m ? "Correct memory" : "Add to memory",
    kind.label,
    key.label,
    value.label,
    lang.label,
    style.label,
    repo.label,
    p(
      m
        ? "Corrections withdraw dependent answers. Confirm the new value in Memory."
        : "Notes stay local. Standard chat receives only confirmed language and style preferences.",
    ),
    actions(
      button(
        "Save",
        async () => {
          const k = kind.f.value;
          const fieldKey =
            k === "note" ? "note." + key.f.value.trim().toLowerCase() : k;
          await call(m ? "correct" : "remember", {
            id: m?.id,
            version: m?.version,
            key: fieldKey,
            value:
              k === "note"
                ? value.f.value
                : k === "reply.language"
                  ? lang.f.value
                  : style.f.value,
            repo: repo.f.value,
            expiresAt: m?.expiresAt,
          });
          await refresh(m ? undefined : null);
          modal.close();
        },
        "primary",
      ),
    ),
  );
}
function memoryDetail(m) {
  const apply = async (action) => {
    await call("memory", { id: m.id, version: m.version, action });
    await refresh();
    if (view === "chat") await history();
    modal.close();
  };
  const nodes = [
    button("Forget", () =>
      confirmDo(
        "Forget this information?",
        "Answers and drafts using it will also be withdrawn.",
        () => apply("forget"),
        "Forget",
      ),
    ),
  ];
  if (!m.key.startsWith("ignore."))
    nodes.push(button("Edit", () => memoryForm(m), "outline"));
  if (m.state !== "confirmed")
    nodes.push(
      button("Dismiss", () => apply("reject")),
      button("Confirm", () => apply("confirm"), "primary"),
    );
  dialog(
    m.origin === "suggestion" && m.reference
      ? "Suggested in chat"
      : memoryName(m),
    p(m.repo || "Local profile"),
    el("div", "evidence", nameOf(m.value)),
    p(nameOf(m.state) + " · " + when(m.updatedAt)),
    actions(...nodes),
  );
}
async function taskDetail(id) {
  const task = await call("task", { id });
  const nodes = [
    el("p", "", task.goal),
    p(nameOf(task.state) + " · " + when(task.created)),
    p("Deadline " + when(task.expires)),
  ];
  if (task.reason)
    nodes.push(
      p(
        {
          approval_required: "Waiting for your approval.",
          execute_action: "Action approved. Run it separately to continue.",
          permissions_changed: "Permissions changed. Create a new plan.",
          check_destination: "Check the destination before continuing.",
        }[task.reason] || task.reason,
      ),
    );
  if (task.globalPause) nodes.push(p("Execution is paused in Activity."));
  for (const step of task.steps) {
    const body = el("div", "evidence");
    body.append(
      el("strong", "", step.position + ". " + nameOf(step.tool)),
      el("div", "", describeStep(step)),
    );
    if (step.completed) body.append(el("div", "result", outcome(step)));
    if (step.action)
      body.append(button("View action", () => review(step.action), "outline"));
    nodes.push(body);
  }
  const run = async (action, single = false) => {
    if (action === "run") await call("run", { id, single });
    else await call("control", { id, action });
    await refresh();
    await taskDetail(id);
  };
  const buttons = [];
  if (!["done", "cancelled", "unknown", "expired"].includes(task.state)) {
    buttons.push(
      button("Cancel", () =>
        confirmDo(
          "Cancel task?",
          task.goal,
          async () => {
            await call("control", { id, action: "cancel" });
            await refresh();
          },
          "Cancel task",
        ),
      ),
    );
    if (task.state === "paused")
      buttons.push(button("Resume", () => run("resume"), "primary"));
    else
      buttons.push(
        button("Pause", () => run("pause")),
        button("One step", () => run("run", true), "outline"),
        button("Run", () => run("run"), "primary"),
      );
  }
  dialog("Task", ...nodes, actions(...buttons));
}
async function review(id) {
  const a = await call("review", { id });
  const updateDecision = async (action) => {
    const changed =
      action === "execute"
        ? await call("execute", { id })
        : await call("decide", { id, action, digest: a.digest });
    await refresh();
    await review(changed.id);
  };
  const nodes = [
    p(nameOf(a.state) + " · " + a.model),
    el("strong", "", "Destination"),
    el("div", "evidence", a.destination),
    el("strong", "", "Content"),
    el("div", "evidence", a.args?.content ?? a.args?.text ?? "Withdrawn"),
  ];
  if (a.tool === "queue_message")
    nodes.push(
      p(
        "The message stays in the local outbox. It will not be published on GitHub.",
      ),
    );
  nodes.push(
    p("Expires at " + when(a.expires)),
    p(
      a.events
        .map((e) => (e.state === "claimed" ? "Running" : nameOf(e.state)))
        .join(" → "),
    ),
  );
  if (a.receipt)
    nodes.push(
      p(
        a.receipt.created
          ? "File created · " + a.receipt.bytes + " bytes"
          : "Saved locally",
      ),
    );
  const buttons = [];
  if (a.task) buttons.push(button("Task", () => taskDetail(a.task), "outline"));
  if (a.state === "pending")
    buttons.push(
      button("Deny", () => updateDecision("deny")),
      button("Approve", () => updateDecision("approve"), "primary"),
    );
  if (a.state === "approved")
    buttons.push(
      button("Revoke", () => updateDecision("revoke")),
      button("Run", () => updateDecision("execute"), "primary"),
    );
  dialog(nameOf(a.tool), ...nodes, actions(...buttons));
}
const manageSkills = skillEditor({
  api: call,
  back: skillsMenu,
  show: (title, nodes, back) => dialog(title, button("Back", back), ...nodes),
  action: (label, fn, primary) => button(label, fn, primary ? "primary" : ""),
  entry: (title, desc, fn) => item(title, desc, fn, "BookOpen"),
});
async function skillsMenu() {
  await refresh();
  dialog(
    "Skills",
    button("My skills", manageSkills, "primary"),
    el(
      "p",
      "dim",
      "Standalone skills use confirmed notes and a local model. Connect to Personal Server for mail and calendar.",
    ),
    ...state.skills
      .filter((s) => s.kinds.includes("note"))
      .map((s) =>
        item(
          s.name,
          s.description,
          () => chooseSkill(s),
          "WandSparkles",
          s.version ? "v" + s.version : "",
        ),
      ),
  );
}
function chooseSkill(skill) {
  const repo = current()?.repo ?? undefined;
  const question = field(
    "Skill question",
    skill.example || input.value,
    "textarea",
  );
  let notesPage = state;
  const sourceChoices = (rows) =>
    rows
      .filter(
        (m) =>
          m.state === "confirmed" &&
          m.key?.startsWith("note.") &&
          (!m.repo || m.repo === repo),
      )
      .map((m) => {
        const label = el("label"),
          c = el("input");
        c.type = "checkbox";
        label.append(c, el("span", "", m.value));
        return { id: m.id, label, c };
      });
  const choices = sourceChoices(state.memory);
  const render = () =>
    dialog(
      skill.name,
      button("Back", skillsMenu),
      question.label,
      el(
        "p",
        "dim",
        choices.length
          ? "Select 1 to 6 confirmed notes."
          : "Add a confirmed note in Memory first.",
      ),
      ...choices.map((c) => c.label),
      ...(notesPage.memoryPage?.next
        ? [
            button("More notes", async () => {
              notesPage = await call("snapshot", {
                paged: true,
                before: notesPage.memoryPage.next,
              });
              choices.push(
                ...sourceChoices(
                  notesPage.memory.filter(
                    (m) => !choices.some((c) => c.id === m.id),
                  ),
                ),
              );
              render();
            }),
          ]
        : []),
      button(
        "Review selection",
        async () => {
          const request = {
            skill: skill.id,
            repo,
            question: question.f.value,
            selection: choices.filter((c) => c.c.checked).map((c) => c.id),
          };
          let review;
          try {
            review = await call("skillPreview", { request });
          } catch {
            throw Error(
              "Choose a local model, enter a question and select 1 to 6 notes.",
            );
          }
          dialog(
            "Review data",
            button("Back", render),
            el(
              "p",
              "dim",
              review.model + " · " + review.provider + " · no tools",
            ),
            ...(review.version
              ? [el("p", "", "v" + review.version + " · " + review.instruction)]
              : []),
            el("p", "", review.question),
            ...review.records.map((r) =>
              el(
                "p",
                "skill-diff",
                "[" + r.ref + "] " + r.title + " · " + r.detail,
              ),
            ),
            button(
              "Run skill",
              async () => {
                const progress = el("p", "", "Analyzing selected notes…");
                const stop = () => call("stop");
                dialog("Running skill", progress, button("Stop", stop));
                modal.addEventListener("close", stop, { once: true });
                try {
                  const result = await call("skillRun", {
                    request,
                    digest: review.digest,
                  });
                  if (modal.open && progress.isConnected)
                    dialog(
                      skill.name,
                      el("p", "skill-diff", result.text),
                      ...result.references.map((r) =>
                        el("p", "dim", "[" + r.ref + "] " + r.title),
                      ),
                      button("Back to skills", skillsMenu),
                    );
                } catch {
                  if (modal.open && progress.isConnected)
                    dialog(
                      "Run interrupted",
                      button("Back to skills", skillsMenu),
                    );
                } finally {
                  modal.removeEventListener("close", stop);
                }
              },
              "primary",
            ),
          );
        },
        "primary",
      ),
    );
  render();
}
function renderPage() {
  const area = el("div", "page-inner");
  page.replaceChildren(area);
  const titles = {
    tasks: "Tasks",
    memory: "Memory",
    approvals: "Approvals",
    activity: "Activity",
  };
  area.append(
    button("Back to chat", () => openChat(thread), "dim", "ArrowLeft"),
    el("h1", "", titles[view]),
  );
  function empty(label, symbol) {
    const box = el("div", "empty", label);
    box.prepend(icon(symbol));
    area.append(box);
  }
  if (view === "memory") {
    area.append(
      row(
        p("Preferences and notes stored on this device."),
        el("div", "spacer"),
        button("Add", () => memoryForm(), "primary", "Plus"),
      ),
    );
    if (state.memoryPage?.before)
      area.append(button("Latest notes", () => refresh(null)));
    for (const m of state.memory)
      area.append(
        item(
          memoryName(m),
          [m.repo, nameOf(m.value)].filter(Boolean).join(" · "),
          () => memoryDetail(m),
          "Brain",
          nameOf(m.state),
        ),
      );
    if (state.memoryPage?.next)
      area.append(button("Older notes", () => refresh(state.memoryPage.next)));
    if (!state.memory.length) empty("You haven't saved anything yet.", "Brain");
  }
  if (view === "tasks") {
    area.append(
      row(
        p("Plans and progress saved after each step."),
        el("div", "spacer"),
        button(
          "New plan",
          async () => {
            await openChat(thread);
            mode = "plan";
            attachmentChip(null);
            update();
            input.focus();
          },
          "primary",
          "Plus",
        ),
      ),
    );
    for (const t of state.tasks)
      area.append(
        item(
          t.goal,
          when(t.created),
          () => taskDetail(t.id),
          "ListChecks",
          nameOf(t.state),
        ),
      );
    if (!state.tasks.length) empty("Create a plan from a goal.", "ListTodo");
  }
  if (view === "approvals") {
    area.append(
      p(
        "Review the destination and content. Approval and execution are separate.",
      ),
    );
    for (const a of state.actions)
      area.append(
        item(
          nameOf(a.tool),
          a.destination,
          () => review(a.id),
          "Inbox",
          nameOf(a.state),
        ),
      );
    if (!state.actions.length) empty("No actions to review.", "Inbox");
  }
  if (view === "activity") {
    area.append(
      row(
        p(
          state.paused
            ? "Execution is paused."
            : "Execution is enabled for active modules.",
        ),
        el("div", "spacer"),
        button(
          state.paused ? "Resume execution" : "Pause all",
          async () => {
            async function toggle() {
              await call("pause", { paused: !state.paused });
              await refresh();
            }
            if (state.paused) await toggle();
            else
              confirmDo(
                "Pause all",
                "Pending approvals will be revoked and tool execution paused.",
                toggle,
                "Pause",
              );
          },
          "outline",
          state.paused ? "Play" : "Pause",
        ),
      ),
    );
    if (state.blockedRun)
      area.append(
        p(
          "Issue triage · " +
            state.blockedRun.status +
            " · " +
            state.blockedRun.id +
            " · New submissions are blocked. Nothing queued. Check this attempt before retrying.",
        ),
      );
    for (const r of state.responsibilities)
      area.append(
        item(
          r.id,
          r.contract.goal,
          () =>
            dialog(
              r.id,
              p(r.contract.repo),
              el("p", "", r.contract.goal),
              p(
                "Runs this month · " +
                  r.used +
                  " / " +
                  r.contract.monthlyRunLimit,
              ),
            ),
          "Folder",
          nameOf(r.state),
        ),
      );
    const entries = [
      ...state.tasks.map((t) => [
        t.created,
        t.goal,
        t.state,
        () => taskDetail(t.id),
        "ListChecks",
      ]),
      ...state.actions.map((a) => [
        a.updated,
        nameOf(a.tool),
        a.state,
        () => review(a.id),
        "Inbox",
      ]),
      ...state.threads.map((t) => [
        t.updated,
        titleOf(t),
        t.messages + (t.messages === 1 ? " message" : " messages"),
        () => openChat(t.id),
        "MessageSquare",
      ]),
    ].sort((a, b) => b[0].localeCompare(a[0]));
    for (const [date, label, status, fn, symbol] of entries)
      area.append(item(label, when(date), fn, symbol, nameOf(status)));
    if (!entries.length && !state.responsibilities.length && !state.blockedRun)
      empty("Your activity will appear here.", "Activity");
  }
}
function showPage(name) {
  ensureFree();
  view = name;
  page.hidden = false;
  $("#chat").hidden = true;
  page.scrollTop = 0;
  sidebar();
  renderPage();
}
async function init() {
  document.querySelectorAll("[data-i]").forEach((n) => {
    n.append(icon(n.dataset.i));
    if (n.title) n.setAttribute("aria-label", n.title);
  });
  const handlers = {
    agents: myAgents,
    workspace: () => openWorkspace(),
    new: () => openChat(),
    collapse: () => {
      document.body.classList.toggle("collapsed");
      localStorage.collapsed = document.body.classList.contains("collapsed")
        ? "yes"
        : "no";
    },
    search,
    settings,
    options: () => options(),
    theme: () => theme(!document.documentElement.classList.contains("dark")),
    send: submit,
    attach: () => $("#file").click(),
    tools: toolMenu,
    skills: skillsMenu,
    plan: () => {
      if (attachment) throw Error("Remove the file before planning.");
      memoryChat = false;
      mode = mode === "plan" ? "chat" : "plan";
      update();
      input.focus();
    },
    ...Object.fromEntries(
      ["tasks", "approvals", "memory", "activity"].map((k) => [
        k,
        async () => {
          showPage(k);
          await refresh();
        },
      ]),
    ),
    ...Object.fromEntries(
      Object.entries({
        writing: "Help me write ",
        ideas: "Give me some ideas for ",
        math: "Calculate ",
        translate: "Translate into English ",
      }).map(([k, v]) => [
        k,
        () => {
          mode = "chat";
          input.value = v;
          update();
          input.focus();
        },
      ]),
    ),
  };
  document
    .querySelectorAll("[data-act]")
    .forEach((n) => (n.onclick = safe(handlers[n.dataset.act])));
  $("#file").onchange = safe(async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 48000) throw Error("Choose a smaller text file.");
    const content = await file.text();
    if (content.includes("\0") || content.length > 11500)
      throw Error("Choose a text file of up to 11,500 characters.");
    attachmentChip({ content, name: file.name });
    toast("The text will be sent to the model with your message.");
    input.focus();
  });
  input.oninput = update;
  document.addEventListener(
    "keydown",
    safe(async (e) => {
      if (modal.open || document.getElementById("agentWizard")) return;
      if (e.ctrlKey && ["n", "k"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        return e.key.toLowerCase() === "n" ? openChat() : search();
      }
      if (e.key === "Escape" && busy) return call("stop");
      if (
        e.target === input &&
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.isComposing
      ) {
        e.preventDefault();
        if (!busy && !send.disabled) await submit();
      }
    }),
  );
  if (localStorage.collapsed === "yes")
    document.body.classList.add("collapsed");
  theme(localStorage.theme === "dark");
  try {
    config = await call("settings");
  } catch (e) {
    if (!activeAgent) throw e;
    sessionStorage.removeItem("hatchAgent");
    activeAgent = null;
    config = await call("settings");
  }
  runtime();
  await refresh();
  await openChat();
}
init().catch(report);
