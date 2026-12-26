import "server-only";

import { getServerEnv, type ServerEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type { IntegrationProvider } from "@/modules/integrations/schemas";

export const GOOGLE_MAIL_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
];
export const MS_GRAPH_MAIL_SCOPES = ["openid", "email", "offline_access", "Mail.Read"];

export interface ProviderReadiness {
  provider: IntegrationProvider;
  configured: boolean;
  scopes: string[];
  missingEnv: string[];
}

export function getProviderReadiness(env: ServerEnv = getServerEnv()): ProviderReadiness[] {
  const googleMissing: string[] = [];
  if (!env.GOOGLE_OAUTH_CLIENT_ID) googleMissing.push("GOOGLE_OAUTH_CLIENT_ID");
  if (!env.GOOGLE_OAUTH_REDIRECT_URI) googleMissing.push("GOOGLE_OAUTH_REDIRECT_URI");
  if (!env.OAUTH_STATE_SECRET) googleMissing.push("OAUTH_STATE_SECRET");
  if (!env.KMS_TOKEN_KEY_NAME) googleMissing.push("KMS_TOKEN_KEY_NAME");

  const msMissing: string[] = [];
  if (!env.MS_GRAPH_CLIENT_ID) msMissing.push("MS_GRAPH_CLIENT_ID");
  if (!env.MS_GRAPH_TENANT_ID) msMissing.push("MS_GRAPH_TENANT_ID");
  if (!env.MS_GRAPH_REDIRECT_URI) msMissing.push("MS_GRAPH_REDIRECT_URI");
  if (!env.OAUTH_STATE_SECRET) msMissing.push("OAUTH_STATE_SECRET");
  if (!env.KMS_TOKEN_KEY_NAME) msMissing.push("KMS_TOKEN_KEY_NAME");

  return [
    {
      provider: "GOOGLE_WORKSPACE",
      configured: googleMissing.length === 0,
      scopes: GOOGLE_MAIL_SCOPES,
      missingEnv: googleMissing,
    },
    {
      provider: "MICROSOFT_365",
      configured: msMissing.length === 0,
      scopes: MS_GRAPH_MAIL_SCOPES,
      missingEnv: msMissing,
    },
  ];
}

export function buildOAuthConsentUrl(params: {
  provider: IntegrationProvider;
  state: string;
  env?: ServerEnv;
}): string {
  const env = params.env ?? getServerEnv();
  const readiness = getProviderReadiness(env).find((p) => p.provider === params.provider);
  if (!readiness || !readiness.configured) {
    throw new AppError(
      "INTEGRATION_NOT_CONFIGURED",
      `${params.provider} OAuth integration is not configured yet. Missing: ${readiness?.missingEnv.join(", ") ?? "unknown"}.`,
      503,
    );
  }

  if (params.provider === "GOOGLE_WORKSPACE") {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", env.GOOGLE_OAUTH_CLIENT_ID ?? "");
    url.searchParams.set("redirect_uri", env.GOOGLE_OAUTH_REDIRECT_URI ?? "");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", GOOGLE_MAIL_SCOPES.join(" "));
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", params.state);
    return url.toString();
  }

  const tenant = encodeURIComponent(env.MS_GRAPH_TENANT_ID ?? "common");
  const url = new URL(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`);
  url.searchParams.set("client_id", env.MS_GRAPH_CLIENT_ID ?? "");
  url.searchParams.set("redirect_uri", env.MS_GRAPH_REDIRECT_URI ?? "");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", MS_GRAPH_MAIL_SCOPES.join(" "));
  url.searchParams.set("state", params.state);
  return url.toString();
}
