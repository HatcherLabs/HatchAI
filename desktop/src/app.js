import { describeStep, outcome } from "../../packages/ui/steps.js";
import {
  createElement,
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
      "Modelul a propus un plan nevalid. Reformulează obiectivul.",
    "Model request interrupted or unreachable":
      "Modelul nu răspunde. Verifică adresa și conexiunea.",
    "Invalid memory key or value":
      "Folosește un titlu scurt, fără spații, și o valoare de cel mult 1.000 de caractere.",
    "Unsupported memory key":
      "Folosește litere fără diacritice, cifre și cratimă în titlul scurt.",
    "Local model failed to start":
      "Modelul local nu a pornit. Verifică fișierele modelului.",
    "Port 58206 is busy":
      "Portul modelului local este ocupat. Închide sesiunea CLI și încearcă din nou.",
    "Set a valid HATCH_MODEL or --model": "Completează numele modelului.",
    "Configure a model first": "Configurează un model în setări.",
    "Expected owner/repository": "Folosește formatul proprietar/proiect.",
    "Invalid text": "Completează câmpurile obligatorii.",
    "Tool permission denied or paused":
      "Instrumentele sunt suspendate sau nu sunt permise.",
    "Expected HTTPS or loopback HTTP without URL credentials or query":
      "Folosește HTTPS sau o adresă HTTP locală, fără chei ori parametri în adresă.",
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
      ib("Închide", () => modal.close(), "X"),
    ),
    ...nodes,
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
function confirmDo(title, message, fn, label = "Confirmă") {
  dialog(
    title,
    el("p", "", message),
    actions(
      button("Înapoi", () => modal.close()),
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
async function call(method, args = {}) {
  const res = await window.hatch.request(method, args);
  if (res.error) throw Error(res.error);
  return res.data;
}
const names = {
  ready: "Pregătită",
  waiting: "În așteptare",
  done: "Finalizat",
  approved: "Aprobat",
  paused: "În pauză",
  pending: "De verificat",
  expired: "Expirat",
  cancelled: "Anulat",
  revoked: "Revocat",
  blocked: "Blocat",
  denied: "Refuzat",
  unknown: "Incert",
  active: "Activ",
  draft: "Ciornă",
  stopped: "Oprit",
  confirmed: "Confirmat",
  contested: "Contestat",
  create_file: "Creează fișier",
  queue_message: "Mesaj local",
  calculate: "Calculator",
  current_time: "Ora UTC",
  draft_issues: "Ciornă pentru issue-uri",
  "reply.language": "Limba răspunsurilor",
  "reply.style": "Stilul răspunsurilor",
  ro: "Română",
  en: "Engleză",
  standard: "Standard",
  brief: "Concis",
};
const nameOf = (s) => (Object.hasOwn(names, s) ? names[s] : s);
const when = (s) =>
  new Date(s).toLocaleString("ro-RO", {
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
const titleOf = (t) => t.title || t.repo || "Conversație nouă";
const current = () => state.threads.find((t) => t.id === thread);
function runtime() {
  $("#modelName").textContent = config.managed
    ? "Qwen3 · 0.6B"
    : config.model || "Alege modelul";
  const status = $("#status");
  status.textContent = config.managed
    ? {
        loading: "Se încarcă modelul…",
        ready: "Model local activ",
        offline: "Model oprit",
      }[config.status] || "Model local"
    : config.model
      ? "Model configurat"
      : "Fără model";
  status.className = config.managed ? config.status : "";
  const local =
    config.managed ||
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(config.baseURL);
  $("#privacy").replaceChildren(
    icon(local ? "ShieldCheck" : "Globe"),
    document.createTextNode(
      !config.model
        ? "Configurează un model pentru a începe"
        : local
          ? "Conversațiile rămân pe acest dispozitiv"
          : "Mesajele sunt trimise către " + new URL(config.baseURL).hostname,
    ),
  );
}
function theme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  localStorage.theme = dark ? "dark" : "light";
  act("theme").replaceChildren(icon(dark ? "Sun" : "Moon"));
  call("theme", { dark }).catch(report);
}
function sidebar() {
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
      ib("Opțiuni pentru " + titleOf(t), () => options(t), "Ellipsis"),
    );
    list.append(r);
  }
  if (!list.children.length)
    list.append(p("Aici vei găsi conversațiile tale."));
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
async function refresh() {
  state = await call("snapshot");
  sidebar();
  if (view !== "chat") renderPage();
}
function update() {
  $("#suggestions").hidden = mode === "plan";
  send.disabled = busy ? false : !input.value.trim() || !compatible;
  send.title = busy ? "Oprește" : "Trimite";
  send.setAttribute("aria-label", send.title);
  send.replaceChildren(icon(busy ? "Square" : "ArrowUp"));
  input.placeholder = !compatible
    ? "Pentru alt model, începe o conversație nouă."
    : mode === "plan"
      ? "Descrie obiectivul planului…"
      : "Scrie un mesaj pentru HatchAI…";
  act("tools").setAttribute("aria-pressed", tools || memoryChat);
  act("tools").querySelector("span").textContent = memoryChat
    ? "Memorie activă"
    : "Instrumente";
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
  if (busy) throw Error("Oprește generarea pentru a schimba conversația.");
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
        "Copiază răspunsul",
        async () => {
          await navigator.clipboard.writeText(text);
          toast("Răspuns copiat");
        },
        "Copy",
      ),
    );
    for (const block of body.querySelectorAll("pre code")) {
      block.parentElement.before(
        button(
          "Copiază codul",
          async () => {
            await navigator.clipboard.writeText(block.textContent);
            toast("Cod copiat");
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
  const turns = thread ? (await call("history", { id: thread })).turns : [];
  compatible = !thread || (await call("match", { id: thread }));
  $("#chat").classList.toggle("fresh", !turns.length);
  for (const t of turns) {
    appendUser(t.prompt);
    if (t.status === "done") {
      assistant(t.answer);
      if (t.context?.memory) {
        const c = t.context,
          proposal = state.memory.find(
            (m) => m.id === c.suggestion && m.state === "pending",
          );
        const info = row(
          button(
            "Context · " +
              c.sources.length +
              (c.sources.length === 1 ? " notiță" : " notițe"),
            () => {
              const notes = [...c.preferences, ...c.sources]
                .map((ref) =>
                  state.memory.find(
                    (n) => n.id === ref.id && n.version === ref.version,
                  ),
                )
                .filter(Boolean);
              dialog(
                "Contextul răspunsului",
                p(
                  c.recent.length +
                    " schimburi recente · " +
                    c.summary.length +
                    " în rezumat",
                ),
                ...notes.map((n) => el("div", "evidence", n.value)),
                ...c.summary
                  .map((id) => turns.find((t) => t.id === id))
                  .filter(Boolean)
                  .map((t) => p(t.prompt.slice(0, 180))),
              );
            },
            "",
            "Brain",
          ),
        );
        if (proposal)
          info.append(
            button(
              "Verifică propunerea",
              () => memoryDetail(proposal),
              "outline",
            ),
          );
        $(".stream").append(info);
      }
    } else {
      const msg = {
        withdrawn: "Răspuns retras după o modificare în memorie.",
        running: "Răspuns în curs.",
        cancelled: "Generare oprită.",
        failed: "Nu am primit un răspuns complet.",
        timeout: "Timpul de așteptare a expirat.",
      }[t.status];
      const r = row(p(msg || t.status));
      if (t.status === "running")
        r.append(
          button("Oprește", () =>
            confirmDo(
              "Oprești generarea?",
              "Verifică dacă acest mesaj este încă procesat în altă fereastră.",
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
            "Reîncearcă",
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
      button(
        "Vezi aprobările",
        () => showPage("approvals"),
        "outline",
        "Inbox",
      ),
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
    throw Error("Alege un model pentru conversație.");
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
    throw Error("Mesajul depășește limita de caractere.");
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
    if (plan || !live) input.value = prompt;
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
        "Redenumește",
        titleOf(t),
        () => {
          const title = field("Titlu", titleOf(t));
          title.f.maxLength = 100;
          dialog(
            "Redenumește",
            title.label,
            actions(
              button(
                "Salvează",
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
      item("Permisiuni", t.repo, () => policy(t.id), "SlidersHorizontal"),
      item(
        "Șterge conversația",
        "Include sarcinile și aprobările asociate.",
        () =>
          confirmDo(
            "Ștergi conversația?",
            titleOf(t),
            async () => {
              ensureFree();
              await call("delete", { id: t.id });
              drafts.delete(t.id);
              await refresh();
              if (t.id === thread) await openChat();
            },
            "Șterge",
          ),
        "Trash2",
      ),
    );
  }
  nodes.push(
    item(
      "Conversație pentru proiect",
      "Leagă un fir nou de un repository.",
      () => {
        const repo = field("Proiect", "");
        repo.f.placeholder = "owner/project";
        dialog(
          "Conversație pentru proiect",
          repo.label,
          actions(
            button(
              "Creează",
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
    item("Setări", "Model și conexiune", settings, "Settings"),
  );
  dialog("Opțiuni", ...nodes);
}
async function search() {
  const term = field("Caută în titluri și mesaje");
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
    if (!list.children.length) list.append(p("Nu am găsit conversații."));
  }
  term.f.oninput = safe(find);
  dialog("Caută în conversații", term.label, list);
  term.f.focus();
  await find();
}
function settings() {
  const url = field(
      "Adresă API",
      config.managed ? "http://127.0.0.1:8080/v1" : config.baseURL,
    ),
    model = field("Numele modelului", config.managed ? "" : config.model),
    key = field("Cheie API opțională", "", "password");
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
    toast("Configurarea a fost salvată.");
  };
  const nodes = [];
  if (config.local)
    nodes.push(
      item(
        "Qwen3 · 0.6B",
        "Pornește local, pe acest dispozitiv.",
        () => save(true),
        "Laptop",
        config.managed ? "Selectat" : "",
      ),
    );
  nodes.push(
    p(
      "Pentru un alt model, introdu datele unui serviciu compatibil Chat Completions. Mesajele vor fi trimise la adresa aleasă.",
    ),
    url.label,
    model.label,
    key.label,
    p(
      "Cheia este folosită doar în această sesiune. La salvare, câmpul gol elimină cheia.",
    ),
    actions(button("Salvează conexiunea", () => save(false), "primary")),
  );
  dialog("Model și conexiune", ...nodes);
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
    "Permisiuni",
    p(
      "Modificarea listei revocă aprobările deschise și invalidează planurile vechi. Fișierele și mesajele cer aprobare separată.",
    ),
    ...checks.map((x) => x.label),
    actions(
      button(
        "Salvează",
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
          toast("Permisiuni actualizate.");
        },
        "primary",
      ),
    ),
  );
}
function toolMenu() {
  if (mode === "plan") return;
  dialog(
    "Instrumente",
    p(
      "Lista permisă a conversației se aplică numai când activezi instrumentele. Un plan folosește direct lista permisă.",
    ),
    item(
      memoryChat ? "Dezactivează memoria" : "Chat cu memorie",
      "Modelul local primește până la 3 notițe relevante și un rezumat al discuțiilor lungi. Tu confirmi propunerile.",
      () => {
        if (
          !memoryChat &&
          !config.managed &&
          !/^https?:\/\/(127\.0\.0\.1|\[::1\])[:/]/.test(config.baseURL)
        )
          return toast("Alege un model local.");
        memoryChat = !memoryChat;
        tools = false;
        update();
        modal.close();
        input.focus();
      },
      "Brain",
    ),
    item(
      tools ? "Dezactivează instrumentele" : "Activează instrumentele",
      "Inițial sunt permise ora UTC și calculatorul.",
      () => {
        memoryChat = false;
        tools = !tools;
        update();
        modal.close();
        input.focus();
      },
      "SlidersHorizontal",
    ),
    item(
      "Editează permisiunile",
      "Pentru conversația curentă",
      async () => policy(await ensureThread()),
      "ShieldCheck",
    ),
  );
}
const memoryName = (m) => nameOf(m.key).replace(/^note\./, "");
function memoryForm(m) {
  const kind = select(
    "Tip",
    {
      "reply.language": "Limba răspunsurilor",
      "reply.style": "Stilul răspunsurilor",
      note: "Notiță locală",
    },
    m?.key?.startsWith("note.") || !m ? "note" : m.key,
  );
  kind.f.disabled = !!m;
  const key = field("Titlu scurt", m?.key?.slice(5) || "");
  key.f.placeholder = "proiect";
  key.f.disabled = !!m;
  const value = field("Notiță", m?.value || "");
  value.f.maxLength = 1000;
  const lang = select(
    "Limbă",
    { ro: "Română", en: "Engleză" },
    m?.value === "en" ? "en" : "ro",
  );
  const style = select(
    "Stil",
    { brief: "Concis", standard: "Standard" },
    m?.value === "brief" ? "brief" : "standard",
  );
  const repo = field("Proiect opțional", m?.repo || "");
  repo.f.disabled = !!m;
  function fields() {
    key.label.hidden = value.label.hidden = kind.f.value !== "note";
    lang.label.hidden = kind.f.value !== "reply.language";
    style.label.hidden = kind.f.value !== "reply.style";
  }
  kind.f.onchange = fields;
  fields();
  dialog(
    m ? "Corectează memoria" : "Adaugă în memorie",
    kind.label,
    key.label,
    value.label,
    lang.label,
    style.label,
    repo.label,
    p(
      m
        ? "Corectarea retrage răspunsurile dependente. Confirmă valoarea nouă din Memorie."
        : "Notițele rămân locale. Modelul primește doar preferințele confirmate pentru limbă și stil.",
    ),
    actions(
      button(
        "Salvează",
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
          await refresh();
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
    button("Uită", () =>
      confirmDo(
        "Uiți această informație?",
        "Se retrag și răspunsurile și ciornele care o folosesc.",
        () => apply("forget"),
        "Uită",
      ),
    ),
  ];
  if (!m.key.startsWith("ignore."))
    nodes.push(button("Editează", () => memoryForm(m), "outline"));
  if (m.state !== "confirmed")
    nodes.push(
      button("Respinge", () => apply("reject")),
      button("Confirmă", () => apply("confirm"), "primary"),
    );
  dialog(
    m.origin === "suggestion" && m.reference
      ? "Propunere din chat"
      : memoryName(m),
    p(m.repo || "Profil local"),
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
    p("Termen " + when(task.expires)),
  ];
  if (task.reason)
    nodes.push(
      p(
        {
          approval_required: "Se așteaptă aprobarea ta.",
          execute_action:
            "Acțiunea este aprobată. Execut-o separat pentru a continua.",
          permissions_changed:
            "Permisiunile s-au schimbat. Creează un plan nou.",
          check_destination: "Verifică destinația înainte de a continua.",
        }[task.reason] || task.reason,
      ),
    );
  if (task.globalPause)
    nodes.push(p("Execuția este suspendată din Activitate."));
  for (const step of task.steps) {
    const body = el("div", "evidence");
    body.append(
      el("strong", "", step.position + ". " + nameOf(step.tool)),
      el("div", "", describeStep(step)),
    );
    if (step.completed) body.append(el("div", "result", outcome(step)));
    if (step.action)
      body.append(
        button("Vezi acțiunea", () => review(step.action), "outline"),
      );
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
      button("Anulează", () =>
        confirmDo(
          "Anulezi sarcina?",
          task.goal,
          async () => {
            await call("control", { id, action: "cancel" });
            await refresh();
          },
          "Anulează sarcina",
        ),
      ),
    );
    if (task.state === "paused")
      buttons.push(button("Reia", () => run("resume"), "primary"));
    else
      buttons.push(
        button("Pauză", () => run("pause")),
        button("Un pas", () => run("run", true), "outline"),
        button("Rulează", () => run("run"), "primary"),
      );
  }
  dialog("Sarcină", ...nodes, actions(...buttons));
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
    el("strong", "", "Destinație"),
    el("div", "evidence", a.destination),
    el("strong", "", "Conținut"),
    el("div", "evidence", a.args?.content ?? a.args?.text ?? "Retras"),
  ];
  if (a.tool === "queue_message")
    nodes.push(
      p("Mesajul se adaugă doar în coada locală. Nu se publică pe GitHub."),
    );
  nodes.push(
    p("Expiră la " + when(a.expires)),
    p(
      a.events
        .map((e) => (e.state === "claimed" ? "În execuție" : nameOf(e.state)))
        .join(" → "),
    ),
  );
  if (a.receipt)
    nodes.push(
      p(
        a.receipt.created
          ? "Fișier creat · " + a.receipt.bytes + " octeți"
          : "Păstrat local",
      ),
    );
  const buttons = [];
  if (a.task)
    buttons.push(button("Sarcină", () => taskDetail(a.task), "outline"));
  if (a.state === "pending")
    buttons.push(
      button("Refuză", () => updateDecision("deny")),
      button("Aprobă", () => updateDecision("approve"), "primary"),
    );
  if (a.state === "approved")
    buttons.push(
      button("Revocă", () => updateDecision("revoke")),
      button("Execută", () => updateDecision("execute"), "primary"),
    );
  dialog(nameOf(a.tool), ...nodes, actions(...buttons));
}
function renderPage() {
  const area = el("div", "page-inner");
  page.replaceChildren(area);
  const titles = {
    tasks: "Sarcini",
    memory: "Memorie",
    approvals: "Aprobări",
    activity: "Activitate",
  };
  area.append(
    button("Înapoi la conversație", () => openChat(thread), "dim", "ArrowLeft"),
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
        p("Preferințe și notițe păstrate pe acest dispozitiv."),
        el("div", "spacer"),
        button("Adaugă", () => memoryForm(), "primary", "Plus"),
      ),
    );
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
    if (!state.memory.length) empty("Nu ai salvat încă nimic.", "Brain");
  }
  if (view === "tasks") {
    area.append(
      row(
        p("Planuri și progres salvat după fiecare pas."),
        el("div", "spacer"),
        button(
          "Plan nou",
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
    if (!state.tasks.length)
      empty("Creează un plan pornind de la un obiectiv.", "ListTodo");
  }
  if (view === "approvals") {
    area.append(
      p(
        "Verifică destinația și conținutul. Aprobarea și execuția sunt separate.",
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
    if (!state.actions.length) empty("Nu ai acțiuni de verificat.", "Inbox");
  }
  if (view === "activity") {
    area.append(
      row(
        p(
          state.paused
            ? "Execuția este în pauză."
            : "Sarcinile și instrumentele sunt disponibile.",
        ),
        el("div", "spacer"),
        button(
          state.paused ? "Reia execuția" : "Pauză globală",
          async () => {
            async function toggle() {
              await call("pause", { paused: !state.paused });
              await refresh();
            }
            if (state.paused) await toggle();
            else
              confirmDo(
                "Pauză globală",
                "Se revocă aprobările deschise și se suspendă execuția instrumentelor.",
                toggle,
                "Pauză",
              );
          },
          "outline",
          state.paused ? "Play" : "Pause",
        ),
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
                "Execuții luna aceasta · " +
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
        t.messages + (t.messages === 1 ? " mesaj" : " mesaje"),
        () => openChat(t.id),
        "MessageSquare",
      ]),
    ].sort((a, b) => b[0].localeCompare(a[0]));
    for (const [date, label, status, fn, symbol] of entries)
      area.append(item(label, when(date), fn, symbol, nameOf(status)));
    if (!entries.length && !state.responsibilities.length)
      empty("Activitatea ta va apărea aici.", "Activity");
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
    plan: () => {
      if (attachment) throw Error("Elimină fișierul înainte de planificare.");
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
        writing: "Ajută-mă să scriu ",
        ideas: "Propune-mi câteva idei pentru ",
        math: "Calculează ",
        translate: "Tradu în română ",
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
    if (file.size > 48000) throw Error("Alege un fișier text mai mic.");
    const content = await file.text();
    if (content.includes("\0") || content.length > 11500)
      throw Error("Alege un fișier text de cel mult 11.500 de caractere.");
    attachmentChip({ content, name: file.name });
    toast("Textul va fi trimis modelului împreună cu mesajul.");
    input.focus();
  });
  input.oninput = update;
  document.addEventListener(
    "keydown",
    safe(async (e) => {
      if (modal.open) return;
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
  config = await call("settings");
  runtime();
  await refresh();
  await openChat();
}
init().catch(report);
