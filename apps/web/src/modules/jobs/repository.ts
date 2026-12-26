import "server-only";

import { and, desc, eq, ilike, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  accountContacts,
  accounts,
  jobAssignments,
  jobs,
  jobSkills,
  skills,
  users,
} from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import type {
  AssignmentRole,
  AssignRecruiterInput,
  CreateJobInput,
  EmploymentType,
  JobPriority,
  JobStatus,
  ListJobsQuery,
  UpdateJobInput,
  WorkMode,
} from "@/modules/jobs/schemas";

export interface JobSummary {
  id: string;
  jobCode: string;
  accountId: string;
  accountName: string | null;
  hiringContactId: string | null;
  title: string;
  description: string;
  locationCity: string | null;
  locationCountry: string | null;
  workMode: WorkMode;
  employmentType: EmploymentType;
  openingsCount: number;
  minExperienceYears: string | null;
  maxExperienceYears: string | null;
  billRateMin: string | null;
  billRateMax: string | null;
  rateCurrency: string | null;
  priority: JobPriority;
  status: JobStatus;
  targetStartDate: string | null;
  createdAt: Date;
  updatedAt: Date;
  skills: string[];
  assignedRecruiters: Array<{ userId: string; fullName: string | null; role: AssignmentRole }>;
}

export interface JobAssignmentRecord {
  id: string;
  jobId: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  assignmentRole: AssignmentRole;
  assignedBy: string;
  assignedAt: Date;
  unassignedAt: Date | null;
  reason: string | null;
}

export interface JobsRepository {
  list(
    query: ListJobsQuery,
    options?: { activeOnly?: boolean; allowedAccountIds?: readonly string[] },
  ): Promise<{ items: JobSummary[]; nextCursor: string | null }>;
  findById(jobId: string): Promise<JobSummary | null>;
  getActiveAssignedUserIds(jobId: string): Promise<string[]>;
  create(input: CreateJobInput, actorId: string): Promise<JobSummary>;
  update(jobId: string, input: UpdateJobInput, actorId: string): Promise<JobSummary>;
  listAssignments(jobId: string): Promise<JobAssignmentRecord[]>;
  assignRecruiter(
    jobId: string,
    input: AssignRecruiterInput,
    actorId: string,
  ): Promise<{ record: JobAssignmentRecord; replacedUserIds: string[] }>;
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

async function hydrateJobs(
  rows: Array<Omit<JobSummary, "skills" | "assignedRecruiters">>,
): Promise<JobSummary[]> {
  if (rows.length === 0) return [];
  const db = getDb();
  const ids = rows.map((r) => r.id);

  const [skillRows, assignRows] = await Promise.all([
    db
      .select({ jobId: jobSkills.jobId, skillName: skills.name })
      .from(jobSkills)
      .innerJoin(skills, eq(jobSkills.skillId, skills.id))
      .where(inArray(jobSkills.jobId, ids)),
    db
      .select({
        jobId: jobAssignments.jobId,
        userId: jobAssignments.userId,
        fullName: users.fullName,
        role: jobAssignments.assignmentRole,
      })
      .from(jobAssignments)
      .leftJoin(users, eq(jobAssignments.userId, users.id))
      .where(and(inArray(jobAssignments.jobId, ids), isNull(jobAssignments.unassignedAt))),
  ]);

  const skillMap = new Map<string, string[]>();
  for (const row of skillRows) {
    const list = skillMap.get(row.jobId) ?? [];
    list.push(row.skillName);
    skillMap.set(row.jobId, list);
  }
  const assignMap = new Map<
    string,
    Array<{ userId: string; fullName: string | null; role: AssignmentRole }>
  >();
  for (const row of assignRows) {
    const list = assignMap.get(row.jobId) ?? [];
    list.push({
      userId: row.userId,
      fullName: row.fullName,
      role: row.role as AssignmentRole,
    });
    assignMap.set(row.jobId, list);
  }

  return rows.map((row) => ({
    ...row,
    skills: skillMap.get(row.id) ?? [],
    assignedRecruiters: assignMap.get(row.id) ?? [],
  }));
}

async function upsertJobSkills(
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  jobId: string,
  skillNames: readonly string[],
): Promise<void> {
  const normalized = Array.from(
    new Map(skillNames.map((s) => [s.trim().toLowerCase(), s.trim()])).values(),
  );
  await tx.delete(jobSkills).where(eq(jobSkills.jobId, jobId));

  for (const name of normalized) {
    const [existing] = await tx
      .select({ id: skills.id })
      .from(skills)
      .where(sql`lower(${skills.name}) = lower(${name})`)
      .limit(1);
    let skillId = existing?.id;
    if (!skillId) {
      const [inserted] = await tx.insert(skills).values({ name }).returning({ id: skills.id });
      skillId = inserted?.id;
    }
    if (skillId) {
      await tx.insert(jobSkills).values({ jobId, skillId }).onConflictDoNothing();
    }
  }
}

export function createDrizzleJobsRepository(): JobsRepository {
  return {
    async list(query, options) {
      if (options?.allowedAccountIds && options.allowedAccountIds.length === 0) {
        return { items: [], nextCursor: null };
      }
      const db = getDb();
      const conditions = [isNull(jobs.deletedAt)];

      if (options?.activeOnly) {
        conditions.push(eq(jobs.status, "OPEN"));
      } else if (query.status) {
        conditions.push(eq(jobs.status, query.status));
      }
      if (options?.allowedAccountIds) {
        conditions.push(inArray(jobs.accountId, [...options.allowedAccountIds]));
      }
      if (query.accountId) {
        conditions.push(eq(jobs.accountId, query.accountId));
      }
      if (query.q) {
        conditions.push(ilike(jobs.title, `%${query.q}%`));
      }
      const cursor = decodeCursor(query.cursor);
      if (cursor) {
        conditions.push(
          sql`(${jobs.updatedAt}, ${jobs.id}) < (${cursor.updatedAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
        );
      }

      const rows = await db
        .select({
          id: jobs.id,
          jobCode: jobs.jobCode,
          accountId: jobs.accountId,
          accountName: accounts.name,
          hiringContactId: jobs.hiringContactId,
          title: jobs.title,
          description: jobs.description,
          locationCity: jobs.locationCity,
          locationCountry: jobs.locationCountry,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          openingsCount: jobs.openingsCount,
          minExperienceYears: jobs.minExperienceYears,
          maxExperienceYears: jobs.maxExperienceYears,
          billRateMin: jobs.billRateMin,
          billRateMax: jobs.billRateMax,
          rateCurrency: jobs.rateCurrency,
          priority: jobs.priority,
          status: jobs.status,
          targetStartDate: jobs.targetStartDate,
          createdAt: jobs.createdAt,
          updatedAt: jobs.updatedAt,
        })
        .from(jobs)
        .leftJoin(accounts, eq(jobs.accountId, accounts.id))
        .where(and(...conditions))
        .orderBy(desc(jobs.updatedAt), desc(jobs.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
      const items = await hydrateJobs(
        pageRows.map((r) => ({
          ...r,
          workMode: r.workMode as WorkMode,
          employmentType: r.employmentType as EmploymentType,
          priority: r.priority as JobPriority,
          status: r.status as JobStatus,
        })),
      );
      const last = pageRows[pageRows.length - 1];
      return {
        items,
        nextCursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
      };
    },

    async findById(jobId) {
      const db = getDb();
      const [row] = await db
        .select({
          id: jobs.id,
          jobCode: jobs.jobCode,
          accountId: jobs.accountId,
          accountName: accounts.name,
          hiringContactId: jobs.hiringContactId,
          title: jobs.title,
          description: jobs.description,
          locationCity: jobs.locationCity,
          locationCountry: jobs.locationCountry,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          openingsCount: jobs.openingsCount,
          minExperienceYears: jobs.minExperienceYears,
          maxExperienceYears: jobs.maxExperienceYears,
          billRateMin: jobs.billRateMin,
          billRateMax: jobs.billRateMax,
          rateCurrency: jobs.rateCurrency,
          priority: jobs.priority,
          status: jobs.status,
          targetStartDate: jobs.targetStartDate,
          createdAt: jobs.createdAt,
          updatedAt: jobs.updatedAt,
        })
        .from(jobs)
        .leftJoin(accounts, eq(jobs.accountId, accounts.id))
        .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)))
        .limit(1);
      if (!row) return null;
      const [hydrated] = await hydrateJobs([
        {
          ...row,
          workMode: row.workMode as WorkMode,
          employmentType: row.employmentType as EmploymentType,
          priority: row.priority as JobPriority,
          status: row.status as JobStatus,
        },
      ]);
      return hydrated ?? null;
    },

    async getActiveAssignedUserIds(jobId) {
      const db = getDb();
      const rows = await db
        .select({ userId: jobAssignments.userId })
        .from(jobAssignments)
        .where(and(eq(jobAssignments.jobId, jobId), isNull(jobAssignments.unassignedAt)));
      return rows.map((r) => r.userId);
    },

    async create(input, actorId) {
      const db = getDb();
      const createdId = await db.transaction(async (tx) => {
        const [acc] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, input.accountId), isNull(accounts.deletedAt)))
          .limit(1);
        if (!acc) throw new NotFoundError("Client account not found.");

        if (input.hiringContactId) {
          const [contact] = await tx
            .select({ id: accountContacts.id })
            .from(accountContacts)
            .where(
              and(
                eq(accountContacts.id, input.hiringContactId),
                eq(accountContacts.accountId, input.accountId),
              ),
            )
            .limit(1);
          if (!contact) throw new NotFoundError("Hiring contact does not belong to this account.");
        }

        const seqResult = await tx.execute<{ next_num: string }>(
          sql`SELECT nextval('job_code_seq')::text AS next_num`,
        );
        const year = new Date().getUTCFullYear();
        const jobCode = `STS-${year}-${String(seqResult.rows[0]?.next_num ?? "1").padStart(4, "0")}`;

        const [inserted] = await tx
          .insert(jobs)
          .values({
            jobCode,
            accountId: input.accountId,
            hiringContactId: input.hiringContactId ?? null,
            title: input.title,
            description: input.description,
            locationCity: input.locationCity ?? null,
            locationCountry: input.locationCountry ?? null,
            workMode: input.workMode,
            employmentType: input.employmentType,
            openingsCount: input.openingsCount,
            minExperienceYears:
              input.minExperienceYears != null ? String(input.minExperienceYears) : null,
            maxExperienceYears:
              input.maxExperienceYears != null ? String(input.maxExperienceYears) : null,
            billRateMin: input.billRateMin != null ? String(input.billRateMin) : null,
            billRateMax: input.billRateMax != null ? String(input.billRateMax) : null,
            rateCurrency: input.rateCurrency ?? null,
            priority: input.priority,
            status: input.status,
            targetStartDate: input.targetStartDate ?? null,
            createdBy: actorId,
            updatedBy: actorId,
          })
          .returning({ id: jobs.id });
        if (!inserted) throw new Error("Failed to create job order.");

        if (input.skills && input.skills.length > 0) {
          await upsertJobSkills(tx, inserted.id, input.skills);
        }
        return inserted.id;
      });

      const created = await this.findById(createdId);
      if (!created) throw new Error("Failed to load created job.");
      return created;
    },

    async update(jobId, input, actorId) {
      const db = getDb();
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)))
          .limit(1);
        if (!existing) throw new NotFoundError("Job order not found.");

        await tx
          .update(jobs)
          .set({
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.locationCity !== undefined ? { locationCity: input.locationCity } : {}),
            ...(input.locationCountry !== undefined
              ? { locationCountry: input.locationCountry }
              : {}),
            ...(input.workMode !== undefined ? { workMode: input.workMode } : {}),
            ...(input.employmentType !== undefined ? { employmentType: input.employmentType } : {}),
            ...(input.openingsCount !== undefined ? { openingsCount: input.openingsCount } : {}),
            ...(input.minExperienceYears !== undefined
              ? {
                  minExperienceYears:
                    input.minExperienceYears != null ? String(input.minExperienceYears) : null,
                }
              : {}),
            ...(input.maxExperienceYears !== undefined
              ? {
                  maxExperienceYears:
                    input.maxExperienceYears != null ? String(input.maxExperienceYears) : null,
                }
              : {}),
            ...(input.billRateMin !== undefined
              ? { billRateMin: input.billRateMin != null ? String(input.billRateMin) : null }
              : {}),
            ...(input.billRateMax !== undefined
              ? { billRateMax: input.billRateMax != null ? String(input.billRateMax) : null }
              : {}),
            ...(input.rateCurrency !== undefined ? { rateCurrency: input.rateCurrency } : {}),
            ...(input.priority !== undefined ? { priority: input.priority } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.targetStartDate !== undefined
              ? { targetStartDate: input.targetStartDate }
              : {}),
            updatedBy: actorId,
            updatedAt: new Date(),
          })
          .where(eq(jobs.id, jobId));

        if (input.skills !== undefined) {
          await upsertJobSkills(tx, jobId, input.skills);
        }
      });

      const updated = await this.findById(jobId);
      if (!updated) throw new NotFoundError("Job order not found.");
      return updated;
    },

    async listAssignments(jobId) {
      const db = getDb();
      const rows = await db
        .select({
          id: jobAssignments.id,
          jobId: jobAssignments.jobId,
          userId: jobAssignments.userId,
          userName: users.fullName,
          userEmail: users.email,
          assignmentRole: jobAssignments.assignmentRole,
          assignedBy: jobAssignments.assignedBy,
          assignedAt: jobAssignments.assignedAt,
          unassignedAt: jobAssignments.unassignedAt,
          reason: jobAssignments.reason,
        })
        .from(jobAssignments)
        .leftJoin(users, eq(jobAssignments.userId, users.id))
        .where(eq(jobAssignments.jobId, jobId))
        .orderBy(desc(jobAssignments.assignedAt));
      return rows.map((r) => ({ ...r, assignmentRole: r.assignmentRole as AssignmentRole }));
    },

    async assignRecruiter(jobId, input, actorId) {
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        // Lock the job row so reassignment history remains strictly serialized.
        const [job] = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)))
          .for("update")
          .limit(1);
        if (!job) throw new NotFoundError("Job order not found.");

        const [targetUser] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
          .limit(1);
        if (!targetUser) throw new NotFoundError("Assignee user not found.");

        const replacedUserIds: string[] = [];
        if (input.replacePrimary && input.assignmentRole === "PRIMARY") {
          const prevPrimary = await tx
            .update(jobAssignments)
            .set({
              unassignedAt: new Date(),
              unassignedBy: actorId,
              reason: input.reason ?? "Reassigned",
            })
            .where(
              and(
                eq(jobAssignments.jobId, jobId),
                eq(jobAssignments.assignmentRole, "PRIMARY"),
                isNull(jobAssignments.unassignedAt),
              ),
            )
            .returning({ userId: jobAssignments.userId });
          for (const row of prevPrimary) {
            if (row.userId !== input.userId) replacedUserIds.push(row.userId);
          }
        }

        const [existingActive] = await tx
          .select({ id: jobAssignments.id })
          .from(jobAssignments)
          .where(
            and(
              eq(jobAssignments.jobId, jobId),
              eq(jobAssignments.userId, input.userId),
              isNull(jobAssignments.unassignedAt),
            ),
          )
          .limit(1);

        let assignmentId: string;
        if (existingActive) {
          await tx
            .update(jobAssignments)
            .set({ assignmentRole: input.assignmentRole })
            .where(eq(jobAssignments.id, existingActive.id));
          assignmentId = existingActive.id;
        } else {
          const [inserted] = await tx
            .insert(jobAssignments)
            .values({
              jobId,
              userId: input.userId,
              assignmentRole: input.assignmentRole,
              assignedBy: actorId,
              reason: input.reason ?? null,
            })
            .returning({ id: jobAssignments.id });
          if (!inserted) throw new Error("Failed to assign recruiter.");
          assignmentId = inserted.id;
        }

        return { assignmentId, replacedUserIds };
      });

      const list = await this.listAssignments(jobId);
      const record = list.find((a) => a.id === result.assignmentId);
      if (!record) throw new Error("Failed to load assignment.");
      return { record, replacedUserIds: result.replacedUserIds };
    },
  };
}
