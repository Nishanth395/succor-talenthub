"use client";

import * as React from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import {
  getFirebaseClientAuth,
  signOutClientSession,
  syncSessionWithServer,
} from "@/lib/auth/firebase-client";
import type { RoleCode } from "@/lib/constants/roles";

export interface SessionUser {
  userId: string;
  email: string;
  fullName: string;
  roles: RoleCode[];
  permissions: string[];
  managedAccountIds?: string[];
}

export interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<SessionUser | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadCurrentUser = React.useCallback(async (): Promise<SessionUser | null> => {
    try {
      const response = await fetch("/api/v1/auth/me", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        return null;
      }
      const payload = (await response.json()) as { data?: SessionUser };
      return payload.data ?? null;
    } catch {
      return null;
    }
  }, []);

  const refreshSession = React.useCallback(async () => {
    const current = await loadCurrentUser();
    setUser(current);
    setLoading(false);
  }, [loadCurrentUser]);

  React.useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const signIn = React.useCallback(
    async (email: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      setError(null);
      try {
        const auth = getFirebaseClientAuth();
        await signInWithEmailAndPassword(auth, email.trim(), password);
        const sync = await syncSessionWithServer(auth);
        if (!sync.authenticated) {
          await auth.signOut();
          const msg = sync.expired
            ? "Session expired. Please sign in again."
            : (sync.errorMessage ?? "Your account is not authorized to access Succor TalentHub.");
          setError(msg);
          return { ok: false, error: msg };
        }
        const current = await loadCurrentUser();
        setUser(current);
        return { ok: Boolean(current) };
      } catch (err) {
        const msg =
          err instanceof Error && err.message.includes("configuration")
            ? "Firebase authentication is not configured yet for this environment."
            : "Unable to sign in. Check your credentials and try again.";
        setError(msg);
        return { ok: false, error: msg };
      }
    },
    [loadCurrentUser],
  );

  const signOut = React.useCallback(async () => {
    try {
      const auth = getFirebaseClientAuth();
      await signOutClientSession(auth);
    } catch {
      // Even if client Firebase SDK is unconfigured, always clear the server session cookie.
      await fetch("/api/v1/auth/session", { method: "DELETE", credentials: "same-origin" });
    } finally {
      setUser(null);
      setError(null);
    }
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({ user, loading, error, signIn, signOut, refreshSession }),
    [user, loading, error, signIn, signOut, refreshSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return ctx;
}
