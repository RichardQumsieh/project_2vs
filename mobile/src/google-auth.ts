/**
 * "Continue with Google" on the phone. Uses @react-native-google-signin/google-signin (the free
 * Original/Credential Manager API, no Firebase): the Android OAuth client is matched by package
 * name + signing SHA-1, and webClientId makes Google return an ID token for our server to verify.
 * The native module is loaded lazily so older builds and tests without it simply hide the button.
 */
import { Platform } from "react-native";

type GoogleModule = typeof import("@react-native-google-signin/google-signin");

let cached: GoogleModule | null | undefined;
let configuredFor: string | null = null;

function load(): GoogleModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require("@react-native-google-signin/google-signin") as GoogleModule;
  } catch {
    cached = null;
  }
  return cached;
}

/** True when this build has the native Google module (Android/iOS builds from this version on). */
export function googleNativeAvailable(): boolean {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return false;
  return load() !== null;
}

export class GoogleSignInCancelled extends Error {
  constructor() { super("cancelled"); this.name = "GoogleSignInCancelled"; }
}

/** Opens Google's account picker and returns a fresh ID token. Throws GoogleSignInCancelled. */
export async function getGoogleIdToken(webClientId: string): Promise<{ idToken: string; name: string | null; email: string | null }> {
  const mod = load();
  if (!mod) throw new Error("Google sign-in needs the latest Sophia app. Update and try again.");
  const { GoogleSignin, statusCodes } = mod;
  if (configuredFor !== webClientId) {
    GoogleSignin.configure({ webClientId, offlineAccess: false, scopes: ["email", "profile"] });
    configuredFor = webClientId;
  }
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Always show the account picker so people can choose which Google account to use.
    await GoogleSignin.signOut().catch(() => undefined);
    const response = await GoogleSignin.signIn();
    if (response.type !== "success") throw new GoogleSignInCancelled();
    const idToken = response.data.idToken;
    if (!idToken) throw new Error("Google didn't return a sign-in token. Please try again.");
    return { idToken, name: response.data.user.name ?? null, email: response.data.user.email ?? null };
  } catch (error) {
    if (error instanceof GoogleSignInCancelled) throw error;
    const code = (error as { code?: string })?.code;
    if (code === statusCodes.SIGN_IN_CANCELLED) throw new GoogleSignInCancelled();
    throw new Error(googleErrorMessage(code, statusCodes));
  }
}

export function googleErrorMessage(code: string | undefined, codes: { IN_PROGRESS: string; PLAY_SERVICES_NOT_AVAILABLE: string }): string {
  if (code === codes.IN_PROGRESS) return "Google sign-in is already open.";
  if (code === codes.PLAY_SERVICES_NOT_AVAILABLE) return "This phone needs Google Play services to sign in with Google.";
  // DEVELOPER_ERROR (10) means the Android OAuth client's package name or SHA-1 doesn't match this build.
  if (code === "10" || code === "DEVELOPER_ERROR") return "Google sign-in isn't set up for this app build yet. Use your email for now.";
  return "Google sign-in didn't finish. Please try again.";
}
