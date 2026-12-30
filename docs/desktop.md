# HatchAI Desktop

The first desktop release targets Windows x64 and has an English interface. It runs HatchEngine and SQLite locally in an Electron main process. It works with a local inference server or a remote Chat Completions endpoint. Model weights, provider keys and user data are separate from the application.

![HatchAI Desktop with the demo model](desktop.png)

Version 0.2.0 also connects to [HatchAI Personal Server](server.md#connect-clients) via `HATCH_DESKTOP_SERVER`. Server mode uses the shared web interface. The local profile, file attachments and local model settings below belong to standalone mode.

## Start from a checkout

Install Node.js 24.12 or later and npm, then run these commands from the repository root.

~~~sh
npm ci --prefix desktop --ignore-scripts
npm run desktop
~~~

The desktop package has its own lockfile. Its first launch downloads the pinned Electron runtime. The CLI and engine still work without the desktop dependencies.

Choose the model name in the top bar or the profile at the bottom of the sidebar. Enter the API base including the version path, the model ID and an optional session key. Remote services require HTTPS. The app saves the address and model name in `model.json`. Enter a key again after restarting. `HATCH_MODEL_URL`, `HATCH_MODEL` and `HATCH_MODEL_KEY` can set the initial connection from the launch environment. A thread stays bound to its original endpoint. Start another conversation to switch endpoints.

## Connect to a personal server

Version 0.4.0 can open the same profile as Android on startup. Follow the [Windows enrollment guide](private-server.md#windows-enrollment). This opens the server interface in an isolated window without the local engine, IPC bridge or local model. Local history stays separate. Close the app and start `HatchAI.exe --local` for the standalone profile. An explicit `HATCH_DESKTOP_SERVER` environment variable takes priority over both modes. Remove it before using private enrollment.

## Local startup on Windows

A trusted local operator can configure automatic startup of an existing CPU llama.cpp installation with a Qwen3 GGUF model. Close the app and create `%APPDATA%\HatchAI\runtime.json` with absolute paths. For example, use the following structure.

~~~json
{
  "executable": "C:/Models/llama.cpp/llama-server.exe",
  "weights": "C:/Models/Qwen3-0.6B-Q8_0.gguf",
  "home": "C:/Users/Example/HatchData"
}
~~~

Only configure a binary and model you trust. This file authorizes execution on startup. The launcher binds to 127.0.0.1 on port 58206 with an ephemeral key and the alias `qwen3-local`. Close other processes using that port first. The app stops its own server on normal exit. You can also use an independently managed inference service without this file.

The default journal directory is `%APPDATA%\HatchAI\profile`. The optional `home` setting and the higher priority `HATCH_DESKTOP_HOME` variable select an existing private Hatch profile. Use the same CLI `--home` to share a profile. Choose a separate folder for tests. Keep these files private and outside source control. The journal stores plaintext, including user messages and any attached text.

## Use the app

- **Ctrl+N** opens a conversation. **Ctrl+K** searches titles and messages. **Enter** sends, **Shift+Enter** inserts a line and **Escape** stops generation or closes a dialog. Use the thread menu to rename, delete, choose permissions or start a project-specific conversation.
- The plus button adds one small text file. Its contents are appended to the prompt, stored locally and sent to the configured model. The combined message limit is 12,000 UTF-16 code units. Images, voice and PDF parsing are outside this release.
- **Tools** enables the thread's permitted [tools](tools.md). **Plan** requests a bounded [task](tasks.md). Review the generated steps in **Tasks** and run one step or all eligible steps. To continue after a write, review, approve and execute the action separately in **Approvals**, then run the task again.
- **Tools → Chat with memory** turns on [local recall, summaries and suggestions](memory.md#memory-intelligence). In Personal Server mode use **+ → Chat with memory** or `/memory`.
- **Skills → My skills** lets you [create and compare versions](skills.md#create-your-own-skill). Standalone runs use confirmed notes with a local model.
- **Memory** manages [preferences and private notes](memory.md). Corrected values require confirmation. **Activity** shows recent conversations, tasks, actions and saved responsibilities. Global pause affects the entire profile and revokes outstanding authorizations.
- The app includes light and dark themes. Closing it stops its live generation. It does not install a scheduler or a background service.

## Verify and package

~~~sh
npm test
npm run demo:desktop
npm test --prefix desktop
npm run desktop:build
node desktop/smoke.cjs desktop/release/win-unpacked/HatchAI.exe
~~~

Run the Electron smoke test before packaging on a fresh checkout to materialize the runtime. It opens real windows with a temporary profile and a deterministic loopback server. It checks streaming, interruption, Markdown rendering, planning, memory, theme, restart, search, renaming, deletion and a model outage. The Linux repository checks exercise the desktop host and syntax without downloading Electron or starting a display.

The Windows build produces a per-user NSIS installer in `desktop/release` and an unpacked app. Builds without a signing certificate are unsigned. Windows may show a publisher warning. There is no automatic updater. Package sources and the distribution terms for bundled libraries are included in the repository or build output. Windows x64 is the tested target.

The renderer uses a sandboxed preload bridge and no Node integration. [DesktopSession](../packages/desktop/index.ts) limits requests to the app's operations. The renderer cannot choose a local executable. Model output goes through a restricted Markdown renderer that excludes links to external resources, scripts, images and interactive elements.
