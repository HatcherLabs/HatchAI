const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  dialog,
  Menu,
} = require("electron");
const { join } = require("node:path");
const {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} = require("node:fs");
const { pathToFileURL } = require("node:url");
const {
  DesktopSession,
  httpModel,
  AgentDirectory,
  AgentRuntimes,
  environmentLimits,
} = require("./engine.cjs");
const agents = new AgentRuntimes();
let directory;
const { localModel } = require("./local.cjs");

app.setName("HatchAI");
app.setAppUserModelId("com.hatcherlabs.hatchai");
const root = app.getPath("userData");
const url = pathToFileURL(join(__dirname, "ui", "index.html")).href;
const read = (name) =>
  existsSync(join(root, name))
    ? JSON.parse(readFileSync(join(root, name), "utf8").replace(/^\uFEFF/, ""))
    : null;
let win,
  host,
  runner,
  options,
  status = "external",
  quitting = false,
  loading = false,
  cancelLoading = false;
function emit(event) {
  if (win && !win.isDestroyed()) win.webContents.send("hatch:event", event);
}
function settings(choice = options) {
  return {
    clientVersion: app.getVersion(),
    baseURL: choice.baseURL,
    model: choice.model,
    hasKey: !!choice.key,
    local: !!runner,
    managed: choice === runner?.options,
    status: choice === runner?.options ? status : "external",
  };
}
function setModel(input) {
  if (loading || host.busy) throw Error("Wait for the current operation");
  const next =
    input.local && runner
      ? runner.options
      : {
          baseURL: String(input.baseURL || "").trim(),
          model: String(input.model || "").trim(),
          key: input.key || undefined,
        };
  httpModel(next);
  const local = next === runner?.options;
  writeFileSync(
    join(root, "model.json"),
    JSON.stringify({ local, model: next.model, baseURL: next.baseURL }),
    { mode: 0o600 },
  );
  options = next;
  if (local) runner.ready().catch(() => {});
  return settings();
}
async function request(method, p = {}, active = null) {
  const choices = [
    options,
    ...(runner && options !== runner.options ? [runner.options] : []),
  ].filter((c) => c.model);
  const targets = choices.map((c) => ({ name: c.model, endpoint: c.baseURL }));
  if (method === "agentList") return directory.list("local", targets, false);
  if (method === "agentCreate") return directory.create("local", p, targets);
  if (method === "agentLifecycle") {
    if (agents.busy(p.id)) throw Error("Agent busy");
    const changed = directory.transition("local", p);
    if (p.archived) await agents.retire(changed);
    else if (directory.monitored().includes(changed))
      await request("snapshot", { paged: true }, changed);
    return true;
  }
  const id = active;
  if (id === null) {
    return dispatch(method, p, host, options);
  }
  const agent = directory.open("local", id, targets);
  return agents.use(
    id,
    async () => {
      const selected = new DesktopSession(agent.path, undefined, agent.id);
      if (selected.identity !== agent.identity) {
        await selected.close();
        throw Error("Agent identity changed");
      }
      selected.resumeTreasury();
      return selected;
    },
    async (selected) => {
      if (method === "agentModules") {
        if (loading) throw Error("Wait for the model");
        return selected.updateModules(p);
      }
      if (method === "configure")
        throw Error("Change the model from the default profile");
      return dispatch(method, p, selected, choices[agent.model], agent.label);
    },
  );
}
async function dispatch(method, p, host, options, label) {
  if (method === "settings") return settings(options);
  if (method === "snapshot")
    return { ...(await host.request("snapshot", p)), agentLabel: label };
  if (method === "configure") return setModel(p);
  if (method === "theme") {
    if (process.platform === "win32")
      win.setTitleBarOverlay({
        color: p.dark ? "#1d1e22" : "#ffffff",
        symbolColor: p.dark ? "#eeeeee" : "#191b20",
        height: 42,
      });
    return;
  }
  if (method === "stop") {
    if (loading) cancelLoading = true;
    return host.request("stop");
  }
  const needsModel = [
    "send",
    "plan",
    "create",
    "match",
    "skillPreview",
    "skillRun",
  ].includes(method);
  if (
    needsModel &&
    method !== "match" &&
    method !== "skillPreview" &&
    options === runner?.options
  ) {
    if (loading) throw Error("Model starting");
    loading = true;
    cancelLoading = false;
    try {
      await runner.ready();
      if (cancelLoading || quitting) throw Error("Turn cancelled");
    } finally {
      loading = false;
    }
  }
  const model = needsModel && options.model ? httpModel(options) : undefined;
  return host.request(method, p, model, emit);
}
async function launchRemote(origin, personal) {
  const target = new URL(origin);
  if (
    target.origin !== origin ||
    !(
      target.protocol === "https:" ||
      (target.protocol === "http:" && target.hostname === "127.0.0.1")
    )
  )
    throw Error(
      "Set HATCH_DESKTOP_SERVER to a dedicated HTTPS origin or loopback address",
    );
  // No local engine, IPC handler or privileged preload in the remote window.
  const isolated = session.fromPartition("persist:hatch-personal");
  const privateHost = personal
    ? require("./private.cjs").identity(personal)
    : null;
  if (privateHost) isolated.setCertificateVerifyProc(privateHost.verify);
  isolated.setPermissionRequestHandler((web, permission, done) => done(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on("will-download", (event) => event.preventDefault());
  isolated.webRequest.onBeforeRequest((details, done) =>
    done({ cancel: new URL(details.url).origin !== origin }),
  );
  win = new BrowserWindow({
    width: 1220,
    height: 824,
    minWidth: 720,
    minHeight: 560,
    show: false,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
    },
  });
  if (privateHost)
    win.webContents.on("select-client-certificate", privateHost.select);
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const event of ["will-navigate", "will-redirect", "will-attach-webview"])
    win.webContents.on(event, (e) => e.preventDefault());
  win.on("closed", () => {
    win = null;
    app.quit();
  });
  win.webContents.setUserAgent(
    win.webContents.getUserAgent() + " HatchAI-Windows/" + app.getVersion(),
  );
  await win.loadURL(origin);
  win.show();
}
async function launch() {
  if (process.env.HATCH_DESKTOP_SERVER)
    return launchRemote(process.env.HATCH_DESKTOP_SERVER);
  const personal = !process.argv.includes("--local") && read("personal.json");
  if (personal) return launchRemote(personal.origin, personal);
  const cfg = read("runtime.json") || {};
  const home =
    process.env.HATCH_DESKTOP_HOME || cfg.home || join(root, "profile");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  host = new DesktopSession(join(home, "journal.sqlite"));
  directory = new AgentDirectory(home);
  if (cfg.executable && cfg.weights)
    runner = localModel(cfg, (value) => {
      status = value;
      emit({ type: "runtime", status: value });
    });
  const saved = read("model.json");
  options = process.env.HATCH_MODEL_URL
    ? {
        ...environmentLimits(),
        baseURL: process.env.HATCH_MODEL_URL,
        model: process.env.HATCH_MODEL || "",
        key: process.env.HATCH_MODEL_KEY,
      }
    : saved && !saved.local
      ? { baseURL: saved.baseURL, model: saved.model }
      : runner?.options || { baseURL: "http://127.0.0.1:8080/v1", model: "" };
  for (const id of directory.monitored())
    await request("snapshot", { paged: true }, id).catch(() =>
      console.warn("Could not resume a treasury monitor"),
    );
  if (options === runner?.options) runner.ready().catch(() => {});
  session.defaultSession.setPermissionRequestHandler(
    (web, permission, respond) => respond(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  ipcMain.handle("hatch:request", async (event, method, p, active) => {
    if (
      !win ||
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== url
    )
      throw Error("Invalid window");
    try {
      return { data: await request(method, p, active) };
    } catch (e) {
      return { error: e.message || "HatchAI error" };
    }
  });
  const overlay =
    process.platform === "win32"
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: {
            color: "#ffffff",
            symbolColor: "#191b20",
            height: 42,
          },
        }
      : {};
  win = new BrowserWindow({
    width: 1220,
    height: 824,
    minWidth: 720,
    minHeight: 560,
    show: false,
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    ...overlay,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      webSecurity: true,
    },
  });
  win.removeMenu();
  win.webContents.on("context-menu", (_, info) => {
    if (!info.isEditable && !info.selectionText) return;
    const entries = [];
    if (info.isEditable)
      entries.push({
        label: "Cut",
        role: "cut",
        enabled: info.editFlags.canCut,
      });
    entries.push({
      label: "Copy",
      role: "copy",
      enabled: info.editFlags.canCopy,
    });
    if (info.isEditable)
      entries.push(
        { label: "Paste", role: "paste", enabled: info.editFlags.canPaste },
        { label: "Select all", role: "selectAll" },
      );
    Menu.buildFromTemplate(entries).popup({ window: win });
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  win.on("closed", () => {
    win = null;
    app.quit();
  });
  await win.loadURL(url);
  win.show();
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    runner?.close();
    directory?.close();
    Promise.allSettled([host?.close(), agents.close()]).finally(() =>
      app.quit(),
    );
  });
  app
    .whenReady()
    .then(launch)
    .catch((e) => {
      dialog.showErrorBox("HatchAI", e.message);
      app.quit();
    });
}
