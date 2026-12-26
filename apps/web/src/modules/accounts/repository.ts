import "server-only";

import { and, desc, eq, ilike, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  accountCommercialTerms,
  accountContacts,
  accounts,
  accountTeamMemberships,
  users,
} from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type {
  AccountStatus,
  AddMembershipInput,
  CreateAccountContactInput,
  CreateAccountInput,
  ListAccountsQuery,
  MembershipRole,
  UpdateAccountInput,
  UpsertCommercialTermsInput,
} from "@/modules/accounts/schemas";

export interface AccountSummary {
  id: string;
  accountCode: string;
  name: string;
  industry: string | null;
  website: string | null;
  status: AccountStatus;
  primaryOwnerId: string;
  primaryOwnerName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AccountContactRecord {
  id: string;
  accountId: string;
  fullName: string;
  email: string | null;
  phoneE164: string | null;
  title: string | null;
  isPrimary: boolean;
  isActive: boolean;
  createdAt: Date;
}

export interface AccountMembershipRecord {
  id: string;
  accountId: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  membershipRole: MembershipRole;
  canViewCommercial: boolean;
  canEditCommercial: boolean;
  assignedBy: string;
  assignedAt: Date;
  endedAt: Date | null;
}

export interface CommercialTermsRecord {
  id: string;
  accountId: string;
  currency: string;
  defaultBillRateMin: string | null;
  defaultBillRateMax: string | null;
  paymentTermsDays: number | null;
  markupPercent: string | null;
  contractReference: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  notes: string | null;
  isActive: boolean;
  updatedBy: string;
  updatedAt: Date;
}

export interface AccountsRepository {
  list(
    query: ListAccountsQuery,
    allowedAccountIds?: readonly string[],
  ): Promise<{ items: AccountSummary[]; nextCursor: string | null }>;
  findById(accountId: string): Promise<AccountSummary | null>;
  create(input: CreateAccountInput, actorId: string): Promise<AccountSummary>;
  update(accountId: string, input: UpdateAccountInput, actorId: string): Promise<AccountSummary>;
  listContacts(accountId: string): Promise<AccountContactRecord[]>;
  addContact(
    accountId: string,
    input: CreateAccountContactInput,
    actorId: string,
  ): Promise<AccountContactRecord>;
  listMemberships(accountId: string): Promise<AccountMembershipRecord[]>;
  addMembership(
    accountId: string,
    input: AddMembershipInput,
    actorId: string,
  ): Promise<AccountMembershipRecord>;
  endMembership(accountId: string, membershipId: string, actorId: string): Promise<void>;
  getActiveCommercialTerms(accountId: string): Promise<CommercialTermsRecord | null>;
  upsertCommercialTerms(
    accountId: string,
    input: UpsertCommercialTermsInput,
    actorId: string,
  ): Promise<CommercialTermsRecord>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(updatedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ updatedAt: updatedAt.toISOString(), id })).toString(
    "base64url",
  );
}

function decodeCursor(cursor?: string): { updatedAt: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      updatedAt?: string;
      id?: string;
    };
    if (!parsed.updatedAt || !parsed.id || !UUID_RE.test(parsed.id)) return null;
    const date = new Date(parsed.updatedAt);
    if (Number.isNaN(date.getTime())) return null;
    return { updatedAt: date, id: parsed.id };
  } catch {
    return null;
  }
}

export function createDrizzleAccountsRepository(): AccountsRepository {
  return {
    async list(query, allowedAccountIds) {
      if (allowedAccountIds && allowedAccountIds.length === 0) {
        return { items: [], nextCursor: null };
      }
      const db = getDb();
      const conditions = [isNull(accounts.deletedAt)];

      if (allowedAccountIds) {
        conditions.push(inArray(accounts.id, [...allowedAccountIds]));
      }
      if (query.status) {
        conditions.push(eq(accounts.status, query.status));
      }
      if (query.q) {
        conditions.push(ilike(accounts.name, `%${query.q}%`));
      }
      const cursor = decodeCursor(query.cursor);
      if (cursor) {
        conditions.push(
          sql`(${accounts.updatedAt}, ${accounts.id}) < (${cursor.updatedAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
        );
      }

      const rows = await db
        .select({
          id: accounts.id,
          accountCode: accounts.accountCode,
          name: accounts.name,
          industry: accounts.industry,
          website: accounts.website,
          status: accounts.status,
          primaryOwnerId: accounts.primaryOwnerId,
          primaryOwnerName: users.fullName,
          createdAt: accounts.createdAt,
          updatedAt: accounts.updatedAt,
        })
        .from(accounts)
        .leftJoin(users, eq(accounts.primaryOwnerId, users.id))
        .where(and(...conditions))
        .orderBy(desc(accounts.updatedAt), desc(accounts.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
      const last = pageRows[pageRows.length - 1];
      return {
        items: pageRows.map((r) => ({ ...r, status: r.status as AccountStatus })),
        nextCursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
      };
    },

    async findById(accountId) {
      const db = getDb();
      const [row] = await db
        .select({
          id: accounts.id,
          accountCode: accounts.accountCode,
          name: accounts.name,
          industry: accounts.industry,
          website: accounts.website,
          status: accounts.status,
          primaryOwnerId: accounts.primaryOwnerId,
          primaryOwnerName: users.fullName,
          createdAt: accounts.createdAt,
          updatedAt: accounts.updatedAt,
        })
        .from(accounts)
        .leftJoin(users, eq(accounts.primaryOwnerId, users.id))
        .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
        .limit(1);
      if (!row) return null;
      return { ...row, status: row.status as AccountStatus };
    },

    async create(input, actorId) {
      const db = getDb();
      const createdId = await db.transaction(async (tx) => {
        const [dup] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(sql`lower(${accounts.name}) = lower(${input.name})`, isNull(accounts.deletedAt)),
          )
          .limit(1);
        if (dup) {
          throw new ConflictError("An account with this name already exists.");
        }

        const ownerId = input.primaryOwnerId ?? actorId;
        const [owner] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, ownerId), isNull(users.deletedAt)))
          .limit(1);
        if (!owner) {
          throw new NotFoundError("Primary owner user not found.");
        }

        const seqResult = await tx.execute<{ next_num: string }>(
          sql`SELECT nextval('account_code_seq')::text AS next_num`,
        );
        const year = new Date().getUTCFullYear();
        const code = `ACC-${year}-${String(seqResult.rows[0]?.next_num ?? "1").padStart(4, "0")}`;

        const [inserted] = await tx
          .insert(accounts)
          .values({
            accountCode: code,
            name: input.name,
            industry: input.industry ?? null,
            website: input.website ?? null,
            status: input.status,
            primaryOwnerId: ownerId,
            createdBy: actorId,
            updatedBy: actorId,
          })
          .returning({ id: accounts.id });
        if (!inserted) throw new Error("Failed to create account.");

        await tx.insert(accountTeamMemberships).values({
          accountId: inserted.id,
          userId: ownerId,
          membershipRole: "ACCOUNT_OWNER",
          canViewCommercial: false,
          canEditCommercial: false,
          assignedBy: actorId,
        });
        return inserted.id;
      });

      const created = await this.findById(createdId);
      if (!created) throw new Error("Failed to load created account.");
      return created;
    },

    async update(accountId, input, actorId) {
      const db = getDb();
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
          .limit(1);
        if (!existing) throw new NotFoundError("Account not found.");

        if (input.name) {
          const [dup] = await tx
            .select({ id: accounts.id })
            .from(accounts)
            .where(
              and(
                sql`lower(${accounts.name}) = lower(${input.name})`,
                isNull(accounts.deletedAt),
                sql`${accounts.id} <> ${accountId}::uuid`,
              ),
            )
            .limit(1);
          if (dup) throw new ConflictError("Another account already uses this name.");
        }

        await tx
          .update(accounts)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.industry !== undefined ? { industry: input.industry } : {}),
            ...(input.website !== undefined ? { website: input.website } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            updatedBy: actorId,
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, accountId));
      });
      const updated = await this.findById(accountId);
      if (!updated) throw new NotFoundError("Account not found.");
      return updated;
    },

    async listContacts(accountId) {
      const db = getDb();
      return db
        .select({
          id: accountContacts.id,
          accountId: accountContacts.accountId,
          fullName: accountContacts.fullName,
          email: accountContacts.email,
          phoneE164: accountContacts.phoneE164,
          title: accountContacts.title,
          isPrimary: accountContacts.isPrimary,
          isActive: accountContacts.isActive,
          createdAt: accountContacts.createdAt,
        })
        .from(accountContacts)
        .where(and(eq(accountContacts.accountId, accountId), eq(accountContacts.isActive, true)))
        .orderBy(desc(accountContacts.isPrimary), accountContacts.fullName);
    },

    async addContact(accountId, input, actorId) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [acc] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
          .for("update")
          .limit(1);
        if (!acc) throw new NotFoundError("Account not found.");

        if (input.isPrimary) {
          await tx
            .update(accountContacts)
            .set({ isPrimary: false, updatedAt: new Date() })
            .where(
              and(eq(accountContacts.accountId, accountId), eq(accountContacts.isPrimary, true)),
            );
        }

        const [inserted] = await tx
          .insert(accountContacts)
          .values({
            accountId,
            fullName: input.fullName,
            email: input.email ?? null,
            phoneE164: input.phoneE164 ?? null,
            title: input.title ?? null,
            isPrimary: input.isPrimary,
            createdBy: actorId,
          })
          .returning({
            id: accountContacts.id,
            accountId: accountContacts.accountId,
            fullName: accountContacts.fullName,
            email: accountContacts.email,
            phoneE164: accountContacts.phoneE164,
            title: accountContacts.title,
            isPrimary: accountContacts.isPrimary,
            isActive: accountContacts.isActive,
            createdAt: accountContacts.createdAt,
          });
        if (!inserted) throw new Error("Failed to create contact.");
        return inserted;
      });
    },

    async listMemberships(accountId) {
      const db = getDb();
      const rows = await db
        .select({
          id: accountTeamMemberships.id,
          accountId: accountTeamMemberships.accountId,
          userId: accountTeamMemberships.userId,
          userName: users.fullName,
          userEmail: users.email,
          membershipRole: accountTeamMemberships.membershipRole,
          canViewCommercial: accountTeamMemberships.canViewCommercial,
          canEditCommercial: accountTeamMemberships.canEditCommercial,
          assignedBy: accountTeamMemberships.assignedBy,
          assignedAt: accountTeamMemberships.assignedAt,
          endedAt: accountTeamMemberships.endedAt,
        })
        .from(accountTeamMemberships)
        .leftJoin(users, eq(accountTeamMemberships.userId, users.id))
        .where(eq(accountTeamMemberships.accountId, accountId))
        .orderBy(desc(accountTeamMemberships.assignedAt));
      return rows.map((r) => ({ ...r, membershipRole: r.membershipRole as MembershipRole }));
    },

    async addMembership(accountId, input, actorId) {
      const db = getDb();
      const membershipId = await db.transaction(async (tx) => {
        const [acc] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
          .for("update")
          .limit(1);
        if (!acc) throw new NotFoundError("Account not found.");

        const [usr] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
          .limit(1);
        if (!usr) throw new NotFoundError("User not found.");

        const [existing] = await tx
          .select({ id: accountTeamMemberships.id })
          .from(accountTeamMemberships)
          .where(
            and(
              eq(accountTeamMemberships.accountId, accountId),
              eq(accountTeamMemberships.userId, input.userId),
              isNull(accountTeamMemberships.endedAt),
            ),
          )
          .limit(1);

        if (existing) {
          await tx
            .update(accountTeamMemberships)
            .set({
              membershipRole: input.membershipRole,
              canViewCommercial: input.canViewCommercial,
              canEditCommercial: input.canEditCommercial,
            })
            .where(eq(accountTeamMemberships.id, existing.id));
          return existing.id;
        }

        const [inserted] = await tx
          .insert(accountTeamMemberships)
          .values({
            accountId,
            userId: input.userId,
            membershipRole: input.membershipRole,
            canViewCommercial: input.canViewCommercial,
            canEditCommercial: input.canEditCommercial,
            assignedBy: actorId,
          })
          .returning({ id: accountTeamMemberships.id });
        if (!inserted) throw new Error("Failed to add account membership.");
        return inserted.id;
      });

      const list = await this.listMemberships(accountId);
      const found = list.find((m) => m.id === membershipId);
      if (!found) throw new Error("Failed to load account membership.");
      return found;
    },

    async endMembership(accountId, membershipId, actorId) {
      const db = getDb();
      const [updated] = await db
        .update(accountTeamMemberships)
        .set({ endedAt: new Date(), endedBy: actorId })
        .where(
          and(
            eq(accountTeamMemberships.id, membershipId),
            eq(accountTeamMemberships.accountId, accountId),
            isNull(accountTeamMemberships.endedAt),
          ),
        )
        .returning({ id: accountTeamMemberships.id });
      if (!updated) throw new NotFoundError("Active membership not found.");
    },

    async getActiveCommercialTerms(accountId) {
      const db = getDb();
      const [row] = await db
        .select({
          id: accountCommercialTerms.id,
          accountId: accountCommercialTerms.accountId,
          currency: accountCommercialTerms.currency,
          defaultBillRateMin: accountCommercialTerms.defaultBillRateMin,
          defaultBillRateMax: accountCommercialTerms.defaultBillRateMax,
          paymentTermsDays: accountCommercialTerms.paymentTermsDays,
          markupPercent: accountCommercialTerms.markupPercent,
          contractReference: accountCommercialTerms.contractReference,
          effectiveFrom: accountCommercialTerms.effectiveFrom,
          effectiveTo: accountCommercialTerms.effectiveTo,
          notes: accountCommercialTerms.notes,
          isActive: accountCommercialTerms.isActive,
          updatedBy: accountCommercialTerms.updatedBy,
          updatedAt: accountCommercialTerms.updatedAt,
        })
        .from(accountCommercialTerms)
        .where(
          and(
            eq(accountCommercialTerms.accountId, accountId),
            eq(accountCommercialTerms.isActive, true),
          ),
        )
        .orderBy(desc(accountCommercialTerms.effectiveFrom))
        .limit(1);
      return row ?? null;
    },

    async upsertCommercialTerms(accountId, input, actorId) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [acc] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
          .for("update")
          .limit(1);
        if (!acc) throw new NotFoundError("Account not found.");

        await tx
          .update(accountCommercialTerms)
          .set({ isActive: false, updatedAt: new Date(), updatedBy: actorId })
          .where(
            and(
              eq(accountCommercialTerms.accountId, accountId),
              eq(accountCommercialTerms.isActive, true),
            ),
          );

        const [inserted] = await tx
          .insert(accountCommercialTerms)
          .values({
            accountId,
            currency: input.currency,
            defaultBillRateMin:
              input.defaultBillRateMin != null ? String(input.defaultBillRateMin) : null,
            defaultBillRateMax:
              input.defaultBillRateMax != null ? String(input.defaultBillRateMax) : null,
            paymentTermsDays: input.paymentTermsDays ?? null,
            markupPercent: input.markupPercent != null ? String(input.markupPercent) : null,
            contractReference: input.contractReference ?? null,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            notes: input.notes ?? null,
            isActive: true,
            updatedBy: actorId,
          })
          .returning({
            id: accountCommercialTerms.id,
            accountId: accountCommercialTerms.accountId,
            currency: accountCommercialTerms.currency,
            defaultBillRateMin: accountCommercialTerms.defaultBillRateMin,
            defaultBillRateMax: accountCommercialTerms.defaultBillRateMax,
            paymentTermsDays: accountCommercialTerms.paymentTermsDays,
            markupPercent: accountCommercialTerms.markupPercent,
            contractReference: accountCommercialTerms.contractReference,
            effectiveFrom: accountCommercialTerms.effectiveFrom,
            effectiveTo: accountCommercialTerms.effectiveTo,
            notes: accountCommercialTerms.notes,
            isActive: accountCommercialTerms.isActive,
            updatedBy: accountCommercialTerms.updatedBy,
            updatedAt: accountCommercialTerms.updatedAt,
          });
        if (!inserted) throw new Error("Failed to save commercial terms.");
        return inserted;
      });
    },
  };
}
