import type { RoleCode } from "@/lib/constants/roles";

/**
 * Verified identity returned strictly by the server-side Firebase Admin verifier.
 * Firebase Auth is identity-only; role/permission claims on tokens are ignored.
 */
export interface VerifiedIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  issuer: string;
  audience: string;
  issuedAt: number;
  expiresAt: number;
}

/**
 * Authoritative internal user record resolved from PostgreSQL (`users` + `user_roles`).
 */
export interface InternalUserRecord {
  id: string;
  identityUid: string;
  email: string;
  fullName: string;
  department: string | null;
  isActive: boolean;
  emailVerified: boolean;
  deletedAt: Date | null;
  roles: RoleCode[];
  managedAccountIds: string[];
  commercialReadAccountIds?: string[];
  commercialWriteAccountIds?: string[];
}

/**
 * Authenticated request actor resolved from verified Firebase identity + PostgreSQL state.
 */
export interface AuthenticatedActor {
  userId: string;
  identityUid: string;
  email: string;
  fullName: string;
  roles: RoleCode[];
  managedAccountIds: string[];
  commercialReadAccountIds?: string[];
  commercialWriteAccountIds?: string[];
}

/**
 * Optional resource scoping metadata evaluated by centralized `authorize()`.
 */
export interface ResourceContext {
  /** Job-assigned recruiter user IDs (for RECRUITER scoped job/pipeline mutations). */
  assignedUserIds?: readonly string[];
  /** Client account ID owning a job, contact, or commercial rate record. */
  accountId?: string;
  /** Client account IDs to which a candidate has been submitted (for ACCOUNT_TEAM scoping). */
  submittedToAccountIds?: readonly string[];
  /** Target user ID for self-scoped actions (e.g., own email integration). */
  ownerUserId?: string;
}

export interface AuditEventInput {
  actorId: string | null;
  actorRole: RoleCode | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  requestId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  changes?: Record<string, unknown>;
}
