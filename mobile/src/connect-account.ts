import * as WebBrowser from "expo-web-browser";
import { withExternalActivity } from "./app-lock";
import { connectOutcome } from "./connected-apps-outcome";
import { sophiaAgentApi } from "./sophia-agent-api";

WebBrowser.maybeCompleteAuthSession();

export const CONNECTED_APPS_RETURN_URL = "com.sophia.messenger://connected-apps";

/** Opens the existing Google / Microsoft OAuth flow and waits for the app to return. */
export async function launchAccountConnection(cookie: string, provider: "google" | "microsoft" | "gmail") {
  const { url, returnUrl } = await sophiaAgentApi.startConnection(cookie, provider);
  const targetReturn = returnUrl || CONNECTED_APPS_RETURN_URL;
  const result = await withExternalActivity(() => WebBrowser.openAuthSessionAsync(url, targetReturn));
  const outcome = result.type === "success" ? connectOutcome(result.url) : null;
  return { result, outcome };
}
