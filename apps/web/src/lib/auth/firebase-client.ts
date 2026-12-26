"use client";

import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getPublicFirebaseConfig, type PublicFirebaseConfig } from "@/lib/env";

/**
 * Minimal contract matching the official `firebase/app` & `firebase/auth` modules.
 * Prevents duplicate app initialization across React/Next.js renders and never
 * embeds privileged Firebase Admin credentials in client code.
 */
interface FirebaseAppModule {
  getApps(): unknown[];
  getApp(): unknown;
  initializeApp(config: PublicFirebaseConfig): unknown;
}

interface FirebaseAuthUser {
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface FirebaseAuthClient {
  currentUser: FirebaseAuthUser | null;
  signOut(): Promise<void>;
}

interface FirebaseAuthModule {
  getAuth(app?: unknown): FirebaseAuthClient;
}

export interface FirebaseClientModules {
  app: FirebaseAppModule;
  auth: FirebaseAuthModule;
}

let cachedClientAuth: FirebaseAuthClient | null = null;
let cachedSdkAuth: Auth | null = null;

/**
 * Initializes the Firebase Web Client SDK exactly once (idempotent singleton).
 * Fails closed when public Firebase environment variables are missing or placeholders.
 */
export function initializeFirebaseClientAuth(
  modules: FirebaseClientModules,
  envSource?: Record<string, string | undefined>,
): FirebaseAuthClient {
  if (cachedClientAuth) {
    return cachedClientAuth;
  }

  const config = getPublicFirebaseConfig(envSource);
  const app =
    modules.app.getApps().length > 0 ? modules.app.getApp() : modules.app.initializeApp(config);

  cachedClientAuth = modules.auth.getAuth(app);
  return cachedClientAuth;
}

/**
 * Returns the singleton official Firebase Web Auth instance for browser flows.
 * Fails closed if public `NEXT_PUBLIC_FIREBASE_*` variables are missing or placeholders.
 */
export function getFirebaseClientAuth(): Auth {
  if (cachedSdkAuth) {
    return cachedSdkAuth;
  }

  const config = getPublicFirebaseConfig();
  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  cachedSdkAuth = getAuth(app);
  return cachedSdkAuth;
}

export function resetFirebaseClientCache(): void {
  cachedClientAuth = null;
  cachedSdkAuth = null;
}

/**
 * Retrieves a valid Firebase ID token for the active user, handling missing or
 * expired sessions cleanly. Never returns raw tokens in errors or logs.
 */
export async function getActiveIdToken(
  auth: FirebaseAuthClient,
  forceRefresh = false,
): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) {
    return null;
  }
  try {
    const token = await user.getIdToken(forceRefresh);
    return token && token.trim().length > 0 ? token : null;
  } catch {
    return null;
  }
}

/**
 * Syncs a verified Firebase ID token with the server HttpOnly session cookie.
 */
export async function syncSessionWithServer(
  auth: FirebaseAuthClient,
  fetchFn: typeof fetch = fetch,
): Promise<{ authenticated: boolean; expired: boolean; errorMessage?: string }> {
  const idToken = await getActiveIdToken(auth, true);
  if (!idToken) {
    return { authenticated: false, expired: true };
  }

  const response = await fetchFn("/api/v1/auth/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    credentials: "same-origin",
  });

  if (response.status === 401) {
    return { authenticated: false, expired: true };
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    return {
      authenticated: false,
      expired: false,
      ...(body?.error?.message ? { errorMessage: body.error.message } : {}),
    };
  }
  return { authenticated: true, expired: false };
}

export async function signOutClientSession(
  auth: FirebaseAuthClient,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await fetchFn("/api/v1/auth/session", {
    method: "DELETE",
    credentials: "same-origin",
  });
  await auth.signOut();
}
