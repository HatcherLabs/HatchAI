import { OAuth2Client, CodeChallengeMethod } from "google-auth-library";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const scope = "https://www.googleapis.com/auth/gmail.readonly";
export const readScopes = [
  scope,
  "https://www.googleapis.com/auth/calendar.events.owned.readonly",
];
export function requestedScopes(mode) {
  if (mode === "calendar")
    return [
      readScopes[1],
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
    ];
  if (mode === true || mode === "both") return readScopes;
  if (mode === false || mode === "gmail") return [scope];
  throw Error("Unknown Google connection");
}
export function verifyScopes(granted, expected) {
  const actual = new Set(
    typeof granted === "string" ? granted.trim().split(/\s+/) : [],
  );
  if (actual.size !== expected.length || !expected.every((s) => actual.has(s)))
    throw Error("Expected only requested Google read access");
}

// Desktop OAuth only. The client secret and refresh token never enter the mobile API or the journal.
export async function connect(
  account,
  installed,
  signal,
  notify = console.log,
  Client = OAuth2Client,
  mode = false,
) {
  const scopes = requestedScopes(mode);
  const state = randomBytes(32).toString("base64url");
  const callback = Promise.withResolvers();
  let origin;
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      !origin ||
      req.method !== "GET" ||
      !req.url?.startsWith("/?") ||
      req.headers.host !== new URL(origin).host
    ) {
      res.writeHead(400);
      return res.end("Invalid request");
    }
    const params = new URL(req.url, origin).searchParams;
    if (params.get("state") !== state) {
      res.writeHead(403);
      return res.end("Invalid state");
    }
    const code = params.get("code");
    if (!code || params.has("error")) {
      callback.reject(Error("Access denied"));
      return res.end("Access denied.");
    }
    callback.resolve(code);
    res.end("Return to HatchAI to check the connection.");
  });
  const abort = () => callback.reject(Error("Authorization cancelled"));
  try {
    await new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen(0, "127.0.0.1", ok);
    });
    origin = "http://127.0.0.1:" + server.address().port;
    const client = new Client({
      clientId: installed.client_id,
      clientSecret: installed.client_secret,
      redirectUri: origin + "/",
    });
    const { codeVerifier, codeChallenge } =
      await client.generateCodeVerifierAsync();
    signal.throwIfAborted();
    signal.addEventListener("abort", abort, { once: true });
    notify(
      mode === "calendar"
        ? "Authorize Calendar in your browser"
        : scopes.length === 2
          ? "Authorize Gmail and Calendar in your browser"
          : "Authorize Gmail in the host browser",
      client.generateAuthUrl({
        state,
        scope: scopes,
        login_hint: account,
        access_type: "offline",
        prompt: "consent",
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      }),
    );
    const code = await callback.promise;
    const { tokens } = await client.getToken({ code, codeVerifier });
    signal.throwIfAborted();
    if (!tokens.access_token) throw Error("Missing Google token");
    verifyScopes(tokens.scope, scopes);
    client.setCredentials(tokens);
    return client;
  } finally {
    signal.removeEventListener("abort", abort);
    server.close();
  }
}

export function googleSource({ oauthClientEnv, ...source }) {
  if (
    source.kind !== "gmail" ||
    source.keyEnv ||
    source.key ||
    !process.env[oauthClientEnv]
  )
    throw Error("Expected a Google Desktop OAuth client path");
  const { installed } = JSON.parse(
    readFileSync(process.env[oauthClientEnv], "utf8"),
  );
  if (!installed?.client_id || !installed.client_secret)
    throw Error("Invalid Google Desktop OAuth client");
  let client;
  return {
    ...source,
    async authorize(signal) {
      client ??= await connect(
        source.account,
        installed,
        AbortSignal.any([signal, AbortSignal.timeout(180000)]),
      );
      try {
        const { token } = await client.getAccessToken();
        if (!token) throw Error("Missing token");
        return token;
      } catch {
        client = undefined;
        throw Error("Reconnect Gmail");
      }
    },
    disconnect() {
      client = undefined;
    },
  };
}
