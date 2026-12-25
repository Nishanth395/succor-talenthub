export { assertAuthorized, authorize, redactCommercialFields } from "@/lib/auth/authorize";
export { buildClearSessionCookieHeader, buildSessionCookieHeader } from "@/lib/auth/cookie";
export {
  getEffectivePermissions,
  PERMISSIONS,
  PRIVILEGED_PERMISSIONS,
  ROLE_PERMISSIONS,
  type Permission,
} from "@/lib/auth/permissions";
export type {
  AuditEventInput,
  AuthenticatedActor,
  InternalUserRecord,
  ResourceContext,
  VerifiedIdentity,
} from "@/lib/auth/types";
