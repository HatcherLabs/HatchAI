import { quoteInput, quoteProvider, readLiveQuote } from "../ui/jupiter.js";
import { responseText } from "./rpc.ts";

// Share the keyless endpoint's budget across agents in this process.
let nextRequest = 0;
export async function liveQuote(
  p: Record<string, unknown>,
  signal: AbortSignal,
  clock: () => number,
) {
  if (p.provider !== quoteProvider) throw Error("Review quote provider");
  const expected = quoteInput(p.asset, p.amount);
  const url = new URL("https://" + quoteProvider + "/swap/v2/order");
  url.search = new URLSearchParams(expected).toString();
  signal.throwIfAborted();
  const now = performance.now();
  if (now < nextRequest) throw Error("Wait before requesting another quote");
  nextRequest = now + 2100;
  try {
    const response = await fetch(url.href, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    const data = JSON.parse(await responseText(response, 65536));
    return {
      ...readLiveQuote(data, expected),
      checked: clock(),
      provider: quoteProvider,
    };
  } catch {
    signal.throwIfAborted();
    throw Error("Jupiter quote unavailable");
  }
}
