// Display only. Never use client metadata for permissions or feature gates.
const version = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-(?:alpha|beta|rc)\.\d{1,5})?$/;
export function versions(host, agent) {
  const match = /\bHatchAI-(Windows|Android)\/([^\s]+)$/.exec(agent);
  return [
    "Host · " +
      (typeof host === "string" && version.test(host) ? host : "Unavailable"),
    match && version.test(match[2])
      ? match[1] + " client · " + match[2]
      : "Client · Unavailable",
  ];
}
