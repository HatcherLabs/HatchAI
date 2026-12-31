import { test } from "node:test";
import assert from "node:assert/strict";
import { versions } from "../packages/ui/versions.js";
test("older clients, old hosts and unmarked browsers report only known build versions", () => {
  assert.deepEqual(versions("0.8.2", "WebView HatchAI-Android/0.6.0"), [
    "Host · 0.8.2",
    "Android client · 0.6.0",
  ]);
  assert.deepEqual(versions(undefined, "Desktop HatchAI-Windows/0.6.1"), [
    "Host · Unavailable",
    "Windows client · 0.6.1",
  ]);
  for (const ua of [
    "browser",
    "HatchAI-Android/account@example.org",
    "Android WebView 122.1",
    "Windows Electron/41.1.1",
  ])
    assert.deepEqual(versions("0.8.2", ua), [
      "Host · 0.8.2",
      "Client · Unavailable",
    ]);
  assert.deepEqual(versions("path/private", "HatchAI-Android/0.6.0/device"), [
    "Host · Unavailable",
    "Client · Unavailable",
  ]);
});
