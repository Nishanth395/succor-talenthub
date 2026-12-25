import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createFirebaseTokenVerifier,
  type FirebaseAdminAuthClient,
  type FirebaseAdminDecodedToken,
} from "@/lib/auth/firebase-admin";
import {
  initializeFirebaseClientAuth,
  resetFirebaseClientCache,
  syncSessionWithServer,
} from "@/lib/auth/firebase-client";
import {
  authenticateRequest,
  extractTokenFromHeaders,
  type UserLookupRepository,
} from "@/lib/auth/session";
import type { InternalUserRecord } from "@/lib/auth/types";
import { parseServerEnv } from "@/lib/env";

const PROJECT_ID = "succor-talenthub-dev";
const NOW = 1_800_000_000;

function validDecodedToken(
  overrides: Partial<FirebaseAdminDecodedToken> = {},
): FirebaseAdminDecodedToken {
  return {
    uid: "fb-uid-001",
    email: "recruiter@succortech.example",
    email_verified: true,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    iat: NOW - 60,
    exp: NOW + 3600,
    ...overrides,
  };
}

function makeInternalUser(overrides: Partial<InternalUserRecord> = {}): InternalUserRecord {
  return {
    id: "usr-001",
    identityUid: "fb-uid-001",
    email: "recruiter@succortech.example",
    fullName: "Asha Rao",
    department: "Talent Acquisition",
    isActive: true,
    emailVerified: true,
    deletedAt: null,
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeAuthClient(
  impl: (token: string, checkRevoked?: boolean) => Promise<FirebaseAdminDecodedToken>,
): FirebaseAdminAuthClient {
  return { verifyIdToken: vi.fn(impl) };
}

function makeUserRepo(user: InternalUserRecord | null): UserLookupRepository {
  return {
    findByIdentityUid: vi.fn(async () => user),
    recordSuccessfulLogin: vi.fn(async () => undefined),
  };
}

function baseEnv() {
  return parseServerEnv({
    APP_ENV: "local",
    FIREBASE_PROJECT_ID: PROJECT_ID,
  });
}

describe("Firebase Admin token verifier", () => {
  it("fails closed when Firebase project config is missing", () => {
    const missingEnv = parseServerEnv({ APP_ENV: "local" });
    expect(() => createFirebaseTokenVerifier({ env: missingEnv })).toThrow(/not configured/i);
  });

  it("verifies a valid token and checks revocation", async () => {
    const authClient = makeAuthClient(async () => validDecodedToken());
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient,
      nowSeconds: () => NOW,
    });

    const identity = await verifier.verifyIdToken("valid-token");
    expect(identity.uid).toBe("fb-uid-001");
    expect(identity.email).toBe("recruiter@succortech.example");
    expect(identity.emailVerified).toBe(true);
    expect(authClient.verifyIdToken).toHaveBeenCalledWith("valid-token", true);
  });

  it("rejects invalid token from SDK", async () => {
    const authClient = makeAuthClient(async () => {
      throw Object.assign(new Error("bad signature"), { code: "auth/argument-error" });
    });
    const verifier = createFirebaseTokenVerifier({ env: baseEnv(), authClient });
    await expect(verifier.verifyIdToken("bad-token")).rejects.toMatchObject({
      statusCode: 401,
      code: "UNAUTHORIZED",
    });
  });

  it("rejects expired token reported by SDK", async () => {
    const authClient = makeAuthClient(async () => {
      throw Object.assign(new Error("expired"), { code: "auth/id-token-expired" });
    });
    const verifier = createFirebaseTokenVerifier({ env: baseEnv(), authClient });
    await expect(verifier.verifyIdToken("expired-token")).rejects.toMatchObject({
      statusCode: 401,
      message: "Session token has expired.",
    });
  });

  it("rejects expired token via defense-in-depth exp check", async () => {
    const authClient = makeAuthClient(async () => validDecodedToken({ exp: NOW - 1 }));
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient,
      nowSeconds: () => NOW,
    });
    await expect(verifier.verifyIdToken("stale-token")).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("rejects revoked token", async () => {
    const authClient = makeAuthClient(async () => {
      throw Object.assign(new Error("revoked"), { code: "auth/id-token-revoked" });
    });
    const verifier = createFirebaseTokenVerifier({ env: baseEnv(), authClient });
    await expect(verifier.verifyIdToken("revoked-token")).rejects.toMatchObject({
      statusCode: 401,
      message: "Session has been revoked.",
    });
  });

  it("rejects wrong Firebase project / audience", async () => {
    const authClient = makeAuthClient(async () =>
      validDecodedToken({ aud: "other-attacker-project" }),
    );
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient,
      nowSeconds: () => NOW,
    });
    await expect(verifier.verifyIdToken("wrong-aud-token")).rejects.toMatchObject({
      statusCode: 401,
      message: "Token audience does not match this Firebase project.",
    });
  });

  it("rejects untrusted issuer", async () => {
    const authClient = makeAuthClient(async () =>
      validDecodedToken({ iss: "https://evil.example.com" }),
    );
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient,
      nowSeconds: () => NOW,
    });
    await expect(verifier.verifyIdToken("wrong-iss-token")).rejects.toMatchObject({
      statusCode: 401,
      message: "Untrusted token issuer.",
    });
  });
});

describe("authenticateRequest session resolution", () => {
  it("extracts token from Bearer header or HttpOnly cookie only", () => {
    expect(
      extractTokenFromHeaders(
        new Headers({ authorization: "Bearer abc.def.ghi" }),
        "talenthub_session",
      ),
    ).toBe("abc.def.ghi");
    expect(
      extractTokenFromHeaders(
        new Headers({ cookie: "other=1; talenthub_session=cookie.tok; foo=bar" }),
        "talenthub_session",
      ),
    ).toBe("cookie.tok");
    expect(extractTokenFromHeaders(new Headers(), "talenthub_session")).toBeNull();
  });

  it("rejects missing token with 401", async () => {
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient: makeAuthClient(async () => validDecodedToken()),
      nowSeconds: () => NOW,
    });
    await expect(
      authenticateRequest({
        headers: new Headers(),
        cookieName: "talenthub_session",
        tokenVerifier: verifier,
        userRepository: makeUserRepo(makeInternalUser()),
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejects unknown Firebase UID without auto-creating user", async () => {
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient: makeAuthClient(async () => validDecodedToken()),
      nowSeconds: () => NOW,
    });
    await expect(
      authenticateRequest({
        headers: new Headers({ authorization: "Bearer valid-tok" }),
        cookieName: "talenthub_session",
        tokenVerifier: verifier,
        userRepository: makeUserRepo(null),
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects disabled internal user", async () => {
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient: makeAuthClient(async () => validDecodedToken()),
      nowSeconds: () => NOW,
    });
    await expect(
      authenticateRequest({
        headers: new Headers({ authorization: "Bearer valid-tok" }),
        cookieName: "talenthub_session",
        tokenVerifier: verifier,
        userRepository: makeUserRepo(makeInternalUser({ isActive: false })),
      }),
    ).rejects.toMatchObject({ statusCode: 403, message: "Account is disabled." });
  });

  it("rejects soft-deleted internal user", async () => {
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient: makeAuthClient(async () => validDecodedToken()),
      nowSeconds: () => NOW,
    });
    await expect(
      authenticateRequest({
        headers: new Headers({ authorization: "Bearer valid-tok" }),
        cookieName: "talenthub_session",
        tokenVerifier: verifier,
        userRepository: makeUserRepo(makeInternalUser({ deletedAt: new Date() })),
      }),
    ).rejects.toMatchObject({ statusCode: 403, message: "Account is disabled." });
  });

  it("rejects unverified email", async () => {
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient: makeAuthClient(async () => validDecodedToken({ email_verified: false })),
      nowSeconds: () => NOW,
    });
    await expect(
      authenticateRequest({
        headers: new Headers({ authorization: "Bearer valid-tok" }),
        cookieName: "talenthub_session",
        tokenVerifier: verifier,
        userRepository: makeUserRepo(makeInternalUser()),
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("ignores browser/token role claims and uses authoritative PostgreSQL roles", async () => {
    // Token claims pretend to be SUPER_ADMIN, while PostgreSQL says RECRUITER.
    const verifier = createFirebaseTokenVerifier({
      env: baseEnv(),
      authClient: makeAuthClient(async () =>
        validDecodedToken({
          role: "SUPER_ADMIN",
          permissions: ["*"],
        } as unknown as Partial<FirebaseAdminDecodedToken>),
      ),
      nowSeconds: () => NOW,
    });

    const actor = await authenticateRequest({
      headers: new Headers({ authorization: "Bearer valid-tok" }),
      cookieName: "talenthub_session",
      tokenVerifier: verifier,
      userRepository: makeUserRepo(makeInternalUser({ roles: ["RECRUITER"] })),
    });

    expect(actor.roles).toEqual(["RECRUITER"]);
  });
});

describe("Firebase client initialization & session expiry", () => {
  it("prevents duplicate Firebase app initialization and fails closed when config missing", () => {
    resetFirebaseClientCache();
    const apps: unknown[] = [];
    const initApp = vi.fn((cfg: unknown) => {
      const app = { cfg };
      apps.push(app);
      return app;
    });
    const fakeAuth = { currentUser: null, signOut: vi.fn(async () => undefined) };
    const modules = {
      app: { getApps: () => apps, getApp: () => apps[0], initializeApp: initApp },
      auth: { getAuth: vi.fn(() => fakeAuth) },
    };

    expect(() => initializeFirebaseClientAuth(modules, {})).toThrow(/missing/i);

    const env = {
      NEXT_PUBLIC_FIREBASE_API_KEY: "public-web-key",
      NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "succor-talenthub-dev.firebaseapp.com",
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: PROJECT_ID,
    };
    const first = initializeFirebaseClientAuth(modules, env);
    const second = initializeFirebaseClientAuth(modules, env);
    expect(first).toBe(second);
    expect(initApp).toHaveBeenCalledTimes(1);
  });

  it("reports expired session when client token cannot be obtained or server returns 401", async () => {
    const expiredAuth = {
      currentUser: {
        getIdToken: vi.fn(async () => {
          throw new Error("expired");
        }),
      },
      signOut: vi.fn(async () => undefined),
    };
    expect(await syncSessionWithServer(expiredAuth)).toEqual({
      authenticated: false,
      expired: true,
    });

    const validAuth = {
      currentUser: { getIdToken: vi.fn(async () => "fresh-tok") },
      signOut: vi.fn(async () => undefined),
    };
    const fetch401 = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;
    expect(await syncSessionWithServer(validAuth, fetch401)).toEqual({
      authenticated: false,
      expired: true,
    });
  });

  it("blocks FIREBASE_AUTH_EMULATOR_HOST in production env validation", () => {
    expect(() =>
      parseServerEnv({
        APP_ENV: "production",
        APP_BASE_URL: "https://talenthub.succortech.example",
        DATABASE_URL: "postgresql://talenthub_app:real-secret@10.0.0.5:5432/talenthub",
        GCP_PROJECT_ID: "succor-talenthub-prod",
        GCS_RESUMES_BUCKET: "succor-resumes-prod",
        FIREBASE_PROJECT_ID: "succor-talenthub-prod",
        FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
        IDENTITY_PLATFORM_ISSUER: "https://securetoken.google.com/succor-talenthub-prod",
        IDENTITY_PLATFORM_AUDIENCE: "succor-talenthub-prod",
        AI_SERVICE_URL: "https://talenthub-ai-prod.run.app",
        AI_SERVICE_AUDIENCE: "https://talenthub-ai-prod.run.app",
      }),
    ).toThrow(/emulator/i);
  });
});
