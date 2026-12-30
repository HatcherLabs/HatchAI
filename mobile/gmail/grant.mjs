import { OAuth2Client } from "google-auth-library";
import { connect, requestedScopes, verifyScopes } from "./index.mjs";
import { readFileSync } from "node:fs";

async function profile(token, account, signal) {
  const res = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress",
    {
      headers: { authorization: "Bearer " + token },
      redirect: "error",
      signal,
    },
  );
  if (!res.ok) throw Error("Gmail profile unavailable");
  if ((await res.json()).emailAddress?.toLowerCase() !== account.toLowerCase())
    throw Error("Wrong Google account");
}

async function calendarAccount(token, account, signal) {
  const response = await fetch(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      headers: { authorization: "Bearer " + token },
      redirect: "error",
      signal,
    },
  );
  if (!response.ok) throw Error("Google identity unavailable");
  const { email, email_verified } = await response.json();
  if (email_verified !== true || email?.toLowerCase() !== account.toLowerCase())
    throw Error("Wrong Google account");
}

export async function authorize(
  account,
  clientFile,
  notify,
  signal = AbortSignal.timeout(600000),
  Client = OAuth2Client,
  mode = "both",
) {
  const { installed } = JSON.parse(
    readFileSync(clientFile, "utf8").replace(/^\uFEFF/, ""),
  );
  if (
    !account?.includes("@") ||
    !installed?.client_id ||
    !installed.client_secret ||
    !installed.redirect_uris?.includes("http://localhost")
  )
    throw Error("Supply a Google Desktop client and an account");
  const { client_id, client_secret } = installed;
  const client = await connect(
    account,
    installed,
    signal,
    notify,
    Client,
    mode,
  );
  const { refresh_token, access_token } = client.credentials;
  if (!refresh_token) throw Error("Offline access is required");
  if (mode === "calendar") await calendarAccount(access_token, account, signal);
  else await profile(access_token, account, signal);
  if (mode !== "gmail") {
    const res = await fetch(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=items(id)",
      {
        headers: { authorization: "Bearer " + access_token },
        redirect: "error",
        signal,
      },
    );
    if (!res.ok) throw Error("Google Calendar unavailable");
    await res.body?.cancel();
  }
  return {
    account,
    client_id,
    client_secret,
    refresh_token,
    scope: requestedScopes(mode).join(" "),
  };
}

// One verified account. Its access token is cached in memory by the official library.
export function googleFeeds(file, Client = OAuth2Client, mode = "both") {
  const expected = requestedScopes(mode);
  const { account, client_id, client_secret, refresh_token, scope } =
    JSON.parse(readFileSync(file, "utf8"));
  verifyScopes(scope, expected);
  if (
    ![account, client_id, client_secret, refresh_token].every(
      (v) => typeof v === "string" && v.trim(),
    )
  )
    throw Error("Incomplete Google grant");
  const client = new Client({
    clientId: client_id,
    clientSecret: client_secret,
  });
  client.setCredentials({ refresh_token });
  async function token(signal) {
    signal.throwIfAborted();
    const { token, res } = await client.getAccessToken();
    signal.throwIfAborted();
    if (!token) throw Error("Reconnect Google");
    if (client.credentials.scope)
      verifyScopes(client.credentials.scope, expected);
    if (res?.data?.scope) verifyScopes(res.data.scope, expected);
    return token;
  }
  return [
    { kind: "gmail", name: "Gmail", google: true, account, authorize: token },
    {
      kind: "calendar",
      name: "Google Calendar",
      account,
      google: true,
      authorize: async (signal) => {
        const key = await token(signal);
        if (mode === "calendar") await calendarAccount(key, account, signal);
        else await profile(key, account, signal);
        return key;
      },
    },
  ].filter((source) => mode === "both" || source.kind === mode);
}
