import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { NotFoundError } from "@/lib/errors";
import type {
  AccountContactRecord,
  AccountMembershipRecord,
  AccountsRepository,
  AccountSummary,
  CommercialTermsRecord,
} from "@/modules/accounts/repository";
import type {
  AddMembershipInput,
  CreateAccountContactInput,
  CreateAccountInput,
  ListAccountsQuery,
  UpdateAccountInput,
  UpsertCommercialTermsInput,
} from "@/modules/accounts/schemas";

export interface AccountsServiceDeps {
  repository: AccountsRepository;
  auditWriter: AuditLogWriter;
}

function isAccountScopedOnly(actor: AuthenticatedActor): boolean {
  return (
    actor.roles.includes("ACCOUNT_TEAM") &&
    !actor.roles.includes("SUPER_ADMIN") &&
    !actor.roles.includes("MANAGER") &&
    !actor.roles.includes("RECRUITER")
  );
}

export function createAccountsService(deps: AccountsServiceDeps) {
  return {
    async listAccounts(
      actor: AuthenticatedActor,
      query: ListAccountsQuery,
    ): Promise<{ items: AccountSummary[]; nextCursor: string | null }> {
      if (isAccountScopedOnly(actor)) {
        // ACCOUNT_TEAM sees only accounts they manage.
        return deps.repository.list(query, actor.managedAccountIds);
      }
      assertAuthorized(actor, "accounts:read");
      return deps.repository.list(query);
    },

    async getAccount(actor: AuthenticatedActor, accountId: string): Promise<AccountSummary> {
      assertAuthorized(actor, "accounts:read", { accountId });
      const account = await deps.repository.findById(accountId);
      if (!account) throw new NotFoundError("Account not found.");
      return account;
    },

    async createAccount(
      actor: AuthenticatedActor,
      input: CreateAccountInput,
      requestId: string,
    ): Promise<AccountSummary> {
      // Only Super Admin may create new client accounts (least privilege).
      assertAuthorized(actor, "accounts:manage_team");
      const created = await deps.repository.create(input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ACCOUNT_CREATED",
        entityType: "account",
        entityId: created.id,
        requestId,
        changes: { accountCode: created.accountCode, name: created.name, status: created.status },
      });
      return created;
    },

    async updateAccount(
      actor: AuthenticatedActor,
      accountId: string,
      input: UpdateAccountInput,
      requestId: string,
    ): Promise<AccountSummary> {
      assertAuthorized(actor, "accounts:write", { accountId });
      const updated = await deps.repository.update(accountId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ACCOUNT_UPDATED",
        entityType: "account",
        entityId: accountId,
        requestId,
        changes: { updatedFields: Object.keys(input) },
      });
      return updated;
    },

    async listContacts(
      actor: AuthenticatedActor,
      accountId: string,
    ): Promise<AccountContactRecord[]> {
      assertAuthorized(actor, "accounts:read", { accountId });
      return deps.repository.listContacts(accountId);
    },

    async addContact(
      actor: AuthenticatedActor,
      accountId: string,
      input: CreateAccountContactInput,
      requestId: string,
    ): Promise<AccountContactRecord> {
      assertAuthorized(actor, "accounts:write", { accountId });
      const created = await deps.repository.addContact(accountId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ACCOUNT_CONTACT_ADDED",
        entityType: "account_contact",
        entityId: created.id,
        requestId,
        changes: { accountId, fullName: created.fullName, isPrimary: created.isPrimary },
      });
      return created;
    },

    async listMemberships(
      actor: AuthenticatedActor,
      accountId: string,
    ): Promise<AccountMembershipRecord[]> {
      assertAuthorized(actor, "accounts:manage_team", { accountId });
      return deps.repository.listMemberships(accountId);
    },

    async addMembership(
      actor: AuthenticatedActor,
      accountId: string,
      input: AddMembershipInput,
      requestId: string,
    ): Promise<AccountMembershipRecord> {
      assertAuthorized(actor, "accounts:manage_team", { accountId });
      const saved = await deps.repository.addMembership(accountId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ACCOUNT_MEMBERSHIP_UPDATED",
        entityType: "account_team_membership",
        entityId: saved.id,
        requestId,
        changes: {
          accountId,
          userId: input.userId,
          membershipRole: input.membershipRole,
          canViewCommercial: input.canViewCommercial,
          canEditCommercial: input.canEditCommercial,
        },
      });
      return saved;
    },

    async endMembership(
      actor: AuthenticatedActor,
      accountId: string,
      membershipId: string,
      requestId: string,
    ): Promise<void> {
      assertAuthorized(actor, "accounts:manage_team", { accountId });
      await deps.repository.endMembership(accountId, membershipId, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ACCOUNT_MEMBERSHIP_ENDED",
        entityType: "account_team_membership",
        entityId: membershipId,
        requestId,
        changes: { accountId },
      });
    },

    async getCommercialTerms(
      actor: AuthenticatedActor,
      accountId: string,
    ): Promise<CommercialTermsRecord | null> {
      assertAuthorized(actor, "commercial:read", { accountId });
      return deps.repository.getActiveCommercialTerms(accountId);
    },

    async upsertCommercialTerms(
      actor: AuthenticatedActor,
      accountId: string,
      input: UpsertCommercialTermsInput,
      requestId: string,
    ): Promise<CommercialTermsRecord> {
      assertAuthorized(actor, "commercial:write", { accountId });
      const saved = await deps.repository.upsertCommercialTerms(accountId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ACCOUNT_COMMERCIAL_TERMS_UPDATED",
        entityType: "account_commercial_terms",
        entityId: saved.id,
        requestId,
        changes: {
          accountId,
          currency: saved.currency,
          effectiveFrom: saved.effectiveFrom,
          effectiveTo: saved.effectiveTo,
        },
      });
      return saved;
    },
  };
}
