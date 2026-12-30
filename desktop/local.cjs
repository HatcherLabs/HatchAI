const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { isAbsolute, dirname, basename } = require("node:path");
const { createServer } = require("node:net");
const { setTimeout: wait } = require("node:timers/promises");

// Only the local operator can configure this optional runner. No IPC accepts an executable or model path.
function localModel(config, notify) {
  const { executable, weights } = config;
  if (
    !isAbsolute(executable) ||
    !isAbsolute(weights) ||
    !["llama-server.exe", "llama-server"].includes(basename(executable)) ||
    !weights.endsWith(".gguf")
  )
    throw Error("Invalid local runner");
  const key = randomUUID();
  const baseURL = "http://127.0.0.1:58206/v1";
  let child,
    starting,
    closed = false;
  async function start() {
    await new Promise((resolve, reject) => {
      const probe = createServer();
      probe.once("error", () => reject(Error("Port 58206 is busy")));
      probe.listen(58206, "127.0.0.1", () => probe.close(resolve));
    });
    if (closed) throw Error("Closing");
    const proc = spawn(
      executable,
      [
        "-m",
        weights,
        "--alias",
        "qwen3-local",
        "-c",
        "8192",
        "-t",
        "4",
        "-np",
        "1",
        "--no-webui",
        "--no-slots",
        "--reasoning",
        "off",
        "--temp",
        "0",
        "--seed",
        "14",
        "--host",
        "127.0.0.1",
        "--port",
        "58206",
      ],
      {
        cwd: dirname(executable),
        windowsHide: true,
        stdio: "ignore",
        env: {
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          PATH: process.env.PATH,
          LLAMA_API_KEY: key,
        },
      },
    );
    child = proc;
    const exited = () => {
      if (child === proc) {
        child = null;
        starting = null;
        notify("offline");
      }
    };
    proc.once("error", exited);
    proc.once("exit", exited);
    for (let i = 0; i < 100 && child === proc; i++) {
      await wait(250);
      try {
        const res = await fetch(baseURL + "/models", {
          headers: { authorization: "Bearer " + key },
          signal: AbortSignal.timeout(1000),
          redirect: "error",
        });
        if (
          res.ok &&
          (await res.json()).data.some((m) => m.id === "qwen3-local") &&
          child === proc &&
          !closed
        ) {
          notify("ready");
          return;
        }
      } catch {}
    }
    if (child === proc) proc.kill();
    throw Error("Local model failed to start");
  }
  return {
    options: { baseURL, model: "qwen3-local", key, contextTokens: 8192 },
    ready() {
      if (!starting) {
        notify("loading");
        starting = start().catch((error) => {
          starting = null;
          notify("offline");
          throw error;
        });
      }
      return starting;
    },
    close() {
      closed = true;
      child?.kill();
    },
  };
}
module.exports = { localModel };
