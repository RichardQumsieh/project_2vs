/**
 * Google Play Developer API v3 client + Pub/Sub OIDC JWT verifier.
 *
 * Uses `jose` (already in backend dependencies) and native `fetch` so no heavy
 * Google SDK package is required. Service account credentials are supplied only
 * via env var GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (file path, base64 JSON, or raw JSON).
 */

import { readFileSync } from "node:fs";
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from "jose";

const ANDROID_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const ANDROID_PUBLISHER_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const GOOGLE_JWKS_URL = new URL("https://www.googleapis.com/oauth2/v3/certs");

export type GoogleServiceAccount = {
  client_email: string;
  private_key: string;
  token_uri?: string;
};

export type PlaySubscriptionLineItemV2 = {
  productId: string;
  expiryTime?: string;
  autoRenewingPlan?: { autoRenewEnabled?: boolean };
  prepaidPlan?: { allowExtendAfterTime?: string };
  offerDetails?: {
    basePlanId?: string;
    offerId?: string;
    offerTags?: string[];
  };
};

export type PlaySubscriptionPurchaseV2 = {
  kind?: string;
  regionCode?: string;
  startTime?: string;
  subscriptionState?:
    | "SUBSCRIPTION_STATE_UNSPECIFIED"
    | "SUBSCRIPTION_STATE_PENDING"
    | "SUBSCRIPTION_STATE_ACTIVE"
    | "SUBSCRIPTION_STATE_PAUSED"
    | "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"
    | "SUBSCRIPTION_STATE_ON_HOLD"
    | "SUBSCRIPTION_STATE_CANCELED"
    | "SUBSCRIPTION_STATE_EXPIRED"
    | "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED";
  latestOrderId?: string;
  linkedPurchaseToken?: string;
  acknowledgementState?:
    | "ACKNOWLEDGEMENT_STATE_UNSPECIFIED"
    | "ACKNOWLEDGEMENT_STATE_PENDING"
    | "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
  lineItems?: PlaySubscriptionLineItemV2[];
  testPurchase?: Record<string, unknown>;
};

export type PlayProductPurchase = {
  kind?: string;
  purchaseTimeMillis?: string;
  /** 0 = Purchased, 1 = Canceled, 2 = Pending */
  purchaseState?: number;
  /** 0 = Yet to be consumed, 1 = Consumed */
  consumptionState?: number;
  /** 0 = Yet to be acknowledged, 1 = Acknowledged */
  acknowledgementState?: number;
  orderId?: string;
  purchaseType?: number;
  regionCode?: string;
};

export interface GooglePlayApiClient {
  getSubscriptionV2(packageName: string, purchaseToken: string): Promise<PlaySubscriptionPurchaseV2>;
  acknowledgeSubscription(packageName: string, subscriptionId: string, purchaseToken: string): Promise<void>;
  getProductPurchase(packageName: string, productId: string, purchaseToken: string): Promise<PlayProductPurchase>;
  acknowledgeProduct(packageName: string, productId: string, purchaseToken: string): Promise<void>;
  consumeProduct(packageName: string, productId: string, purchaseToken: string): Promise<void>;
}

export class GooglePlayApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GooglePlayApiError";
  }
}

/**
 * Parse GOOGLE_PLAY_SERVICE_ACCOUNT_JSON from raw JSON, base64-encoded JSON, or a file path.
 */
export function loadServiceAccount(raw: string | undefined): GoogleServiceAccount | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  let jsonText = trimmed;
  if (!trimmed.startsWith("{")) {
    // Try base64 first if it looks like base64 JSON (starts with eyJ)
    if (/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed) && trimmed.startsWith("eyJ")) {
      jsonText = Buffer.from(trimmed, "base64").toString("utf8");
    } else {
      jsonText = readFileSync(trimmed, "utf8");
    }
  }

  const parsed = JSON.parse(jsonText) as Partial<GoogleServiceAccount>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is missing client_email or private_key.");
  }
  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key,
    token_uri: parsed.token_uri || GOOGLE_TOKEN_URL,
  };
}

export class LiveGooglePlayApiClient implements GooglePlayApiClient {
  private cachedToken: { token: string; expiresAtMs: number } | null = null;

  constructor(
    private readonly serviceAccount: GoogleServiceAccount,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async getAccessToken(): Promise<string> {
    const nowMs = Date.now();
    if (this.cachedToken && this.cachedToken.expiresAtMs - 60_000 > nowMs) {
      return this.cachedToken.token;
    }

    const tokenUri = this.serviceAccount.token_uri || GOOGLE_TOKEN_URL;
    const key = await importPKCS8(this.serviceAccount.private_key, "RS256");
    const assertion = await new SignJWT({ scope: ANDROID_PUBLISHER_SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(this.serviceAccount.client_email)
      .setSubject(this.serviceAccount.client_email)
      .setAudience(tokenUri)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);

    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    });
    const response = await this.fetchImpl(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (!response.ok) {
      throw new GooglePlayApiError(response.status, "play_auth_failed", `Google OAuth token exchange failed (${response.status})`);
    }
    const data = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new GooglePlayApiError(502, "play_auth_failed", "Google OAuth response missing access_token");
    }
    this.cachedToken = {
      token: data.access_token,
      expiresAtMs: nowMs + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: Record<string, unknown>): Promise<T> {
    const token = await this.getAccessToken();
    const response = await this.fetchImpl(`${ANDROID_PUBLISHER_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new GooglePlayApiError(
        response.status,
        response.status === 404 || response.status === 410 ? "play_purchase_not_found" : "play_api_error",
        `Google Play API error (${response.status}): ${text.slice(0, 240)}`,
      );
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async getSubscriptionV2(packageName: string, purchaseToken: string): Promise<PlaySubscriptionPurchaseV2> {
    const pkg = encodeURIComponent(packageName);
    const tok = encodeURIComponent(purchaseToken);
    return this.call<PlaySubscriptionPurchaseV2>("GET", `/${pkg}/purchases/subscriptionsv2/tokens/${tok}`);
  }

  async acknowledgeSubscription(packageName: string, subscriptionId: string, purchaseToken: string): Promise<void> {
    const pkg = encodeURIComponent(packageName);
    const sub = encodeURIComponent(subscriptionId);
    const tok = encodeURIComponent(purchaseToken);
    await this.call<void>("POST", `/${pkg}/purchases/subscriptions/${sub}/tokens/${tok}:acknowledge`, {});
  }

  async getProductPurchase(packageName: string, productId: string, purchaseToken: string): Promise<PlayProductPurchase> {
    const pkg = encodeURIComponent(packageName);
    const prod = encodeURIComponent(productId);
    const tok = encodeURIComponent(purchaseToken);
    return this.call<PlayProductPurchase>("GET", `/${pkg}/purchases/products/${prod}/tokens/${tok}`);
  }

  async acknowledgeProduct(packageName: string, productId: string, purchaseToken: string): Promise<void> {
    const pkg = encodeURIComponent(packageName);
    const prod = encodeURIComponent(productId);
    const tok = encodeURIComponent(purchaseToken);
    await this.call<void>("POST", `/${pkg}/purchases/products/${prod}/tokens/${tok}:acknowledge`, {});
  }

  async consumeProduct(packageName: string, productId: string, purchaseToken: string): Promise<void> {
    const pkg = encodeURIComponent(packageName);
    const prod = encodeURIComponent(productId);
    const tok = encodeURIComponent(purchaseToken);
    await this.call<void>("POST", `/${pkg}/purchases/products/${prod}/tokens/${tok}:consume`);
  }
}

export type PubSubOidcVerifyResult =
  | { ok: true; email?: string; sub?: string }
  | { ok: false; reason: string };

export type PubSubOidcVerifier = (authHeader: string | undefined) => Promise<PubSubOidcVerifyResult>;

let cachedGoogleJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function googleJwks() {
  if (!cachedGoogleJwks) cachedGoogleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  return cachedGoogleJwks;
}

/**
 * Verifies the Google Cloud Pub/Sub push OIDC JWT in the Authorization header.
 * Checks cryptographic signature against Google's JWKS, issuer, audience,
 * email_verified, and optional expected service account email.
 */
export function createPubSubOidcVerifier(opts: {
  audience?: string;
  expectedEmail?: string;
  jwks?: ReturnType<typeof createRemoteJWKSet>;
}): PubSubOidcVerifier {
  return async (authHeader: string | undefined): Promise<PubSubOidcVerifyResult> => {
    if (!opts.audience) {
      return { ok: false, reason: "PLAY_RTDN_AUDIENCE is not configured" };
    }
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return { ok: false, reason: "Missing Bearer OIDC token" };
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      return { ok: false, reason: "Empty Bearer OIDC token" };
    }
    try {
      const { payload } = await jwtVerify(token, opts.jwks ?? googleJwks(), {
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        audience: opts.audience,
      });
      if (payload.email_verified !== true) {
        return { ok: false, reason: "OIDC token email_verified is not true" };
      }
      const email = typeof payload.email === "string" ? payload.email : undefined;
      if (opts.expectedEmail && email?.toLowerCase() !== opts.expectedEmail.toLowerCase()) {
        return { ok: false, reason: "OIDC token email does not match expected Pub/Sub service account" };
      }
      return { ok: true, email, sub: typeof payload.sub === "string" ? payload.sub : undefined };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : "Invalid OIDC token" };
    }
  };
}
