import "server-only";

import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  candidateNotes,
  candidates,
  candidateSkills,
  resumeEvents,
  resumeVersions,
  skills,
  submissions,
  users,
} from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import {
  deriveExperienceBand,
  type ExperienceBand,
  getExperienceBandBounds,
} from "@/modules/candidates/experience-bands";
import type {
  AvailabilityStatus,
  CandidateStatus,
  CreateCandidateInput,
  CreateCandidateNoteInput,
  DuplicateCheckInput,
  EmploymentPreference,
  ListCandidatesQuery,
  NoteVisibility,
  SuitabilityStatus,
  UpdateCandidateInput,
} from "@/modules/candidates/schemas";

export interface CandidateSummary {
  id: string;
  fullName: string;
  primaryEmail: string | null;
  phoneE164: string | null;
  locationCity: string | null;
  locationCountry: string | null;
  currentTitle: string | null;
  currentCompany: string | null;
  totalExperienceYears: string | null;
  experienceBand: ExperienceBand | null;
  noticePeriodDays: number | null;
  expectedCompensation: string | null;
  compensationCurrency: string | null;
  workAuthorization: string | null;
  employmentPreferences: EmploymentPreference[];
  availabilityDate: string | null;
  availabilityStatus: AvailabilityStatus;
  isBench: boolean;
  benchStartDate: string | null;
  benchNotes: string | null;
  linkedinUrl: string | null;
  status: CandidateStatus;
  currentResumeVersionId: string | null;
  createdBy: string;
  createdByName?: string | null;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
  skills: string[];
  resumeCount: number;
  latestSuitabilityStatus: SuitabilityStatus | null;
  latestUploaderName: string | null;
}

export interface CandidateNoteRecord {
  id: string;
  candidateId: string;
  authorId: string;
  authorName: string | null;
  visibility: NoteVisibility;
  body: string;
  createdAt: Date;
}

export interface DuplicateMatch {
  candidateId: string;
  fullName: string;
  primaryEmail: string | null;
  phoneE164: string | null;
  matchReasons: Array<"EMAIL" | "PHONE" | "RESUME_SHA256">;
}

export interface CandidatesRepository {
  list(
    query: ListCandidatesQuery,
  ): Promise<{ items: CandidateSummary[]; nextCursor: string | null }>;
  findById(candidateId: string): Promise<CandidateSummary | null>;
  create(input: CreateCandidateInput, actorId: string): Promise<CandidateSummary>;
  update(
    candidateId: string,
    input: UpdateCandidateInput,
    actorId: string,
  ): Promise<CandidateSummary>;
  softDelete(candidateId: string, actorId: string): Promise<void>;
  findDuplicates(input: DuplicateCheckInput): Promise<DuplicateMatch[]>;
  listNotes(candidateId: string): Promise<CandidateNoteRecord[]>;
  addNote(
    candidateId: string,
    input: CreateCandidateNoteInput,
    authorId: string,
  ): Promise<CandidateNoteRecord>;
  mergeCandidates(params: {
    sourceCandidateId: string;
    targetCandidateId: string;
    actorId: string;
    reason: string;
  }): Promise<{
    transferredResumes: number;
    transferredNotes: number;
    transferredSkills: number;
  }>;
}

function encodeCursor(updatedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ updatedAt: updatedAt.toISOString(), id })).toString(
    "base64url",
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeCursor(cursor: string | undefined): { updatedAt: Date; id: string } | null {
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

async function hydrateCandidates(
  rows: Array<
    Omit<
      CandidateSummary,
      "skills" | "resumeCount" | "experienceBand" | "latestSuitabilityStatus" | "latestUploaderName"
    >
  >,
): Promise<CandidateSummary[]> {
  if (rows.length === 0) return [];
  const db = getDb();
  const ids = rows.map((r) => r.id);

  const [skillRows, resumeRows] = await Promise.all([
    db
      .select({ candidateId: candidateSkills.candidateId, skillName: skills.name })
      .from(candidateSkills)
      .innerJoin(skills, eq(candidateSkills.skillId, skills.id))
      .where(inArray(candidateSkills.candidateId, ids)),
    db
      .select({
        id: resumeVersions.id,
        candidateId: resumeVersions.candidateId,
        versionNumber: resumeVersions.versionNumber,
        parseStatus: resumeVersions.parseStatus,
        suitabilityStatus: resumeVersions.suitabilityStatus,
        uploadedByName: users.fullName,
      })
      .from(resumeVersions)
      .leftJoin(users, eq(resumeVersions.uploadedBy, users.id))
      .where(inArray(resumeVersions.candidateId, ids))
      .orderBy(desc(resumeVersions.versionNumber)),
  ]);

  const skillMap = new Map<string, string[]>();
  for (const row of skillRows) {
    const list = skillMap.get(row.candidateId) ?? [];
    list.push(row.skillName);
    skillMap.set(row.candidateId, list);
  }
  const countMap = new Map<string, number>();
  const latestMap = new Map<
    string,
    { suitabilityStatus: SuitabilityStatus; uploadedByName: string | null }
  >();
  const currentResumeIds = new Set(
    rows.map((r) => r.currentResumeVersionId).filter((v): v is string => Boolean(v)),
  );
  for (const row of resumeRows) {
    if (!row.candidateId) continue;
    countMap.set(row.candidateId, (countMap.get(row.candidateId) ?? 0) + 1);
    if (
      row.parseStatus !== "PENDING_UPLOAD" &&
      (currentResumeIds.has(row.id) || !latestMap.has(row.candidateId))
    ) {
      latestMap.set(row.candidateId, {
        suitabilityStatus: row.suitabilityStatus as SuitabilityStatus,
        uploadedByName: row.uploadedByName ?? null,
      });
    }
  }

  return rows.map((row) => {
    const latest = latestMap.get(row.id);
    return {
      ...row,
      experienceBand: deriveExperienceBand(row.totalExperienceYears),
      skills: skillMap.get(row.id) ?? [],
      resumeCount: countMap.get(row.id) ?? 0,
      latestSuitabilityStatus: latest?.suitabilityStatus ?? null,
      latestUploaderName: latest?.uploadedByName ?? null,
    };
  });
}

async function upsertCandidateSkills(
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  candidateId: string,
  skillNames: readonly string[],
): Promise<void> {
  const normalized = Array.from(
    new Map(skillNames.map((s) => [s.trim().toLowerCase(), s.trim()])).values(),
  );
  await tx.delete(candidateSkills).where(eq(candidateSkills.candidateId, candidateId));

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
      await tx
        .insert(candidateSkills)
        .values({ candidateId, skillId, source: "RECRUITER_ADDED" })
        .onConflictDoNothing();
    }
  }
}

export function createDrizzleCandidatesRepository(): CandidatesRepository {
  return {
    async list(query) {
      const db = getDb();
      const conditions = [isNull(candidates.deletedAt)];

      if (query.status) {
        conditions.push(eq(candidates.status, query.status));
      }
      if (query.isBench !== undefined) {
        conditions.push(eq(candidates.isBench, query.isBench === "true"));
      }
      if (query.availabilityStatus) {
        conditions.push(eq(candidates.availabilityStatus, query.availabilityStatus));
      }
      if (query.createdBy) {
        conditions.push(eq(candidates.createdBy, query.createdBy));
      }
      if (query.minExperience !== undefined) {
        conditions.push(
          sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric >= ${query.minExperience}`,
        );
      }
      if (query.maxExperience !== undefined) {
        conditions.push(
          sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric <= ${query.maxExperience}`,
        );
      }
      if (query.experienceBand) {
        const bounds = getExperienceBandBounds(query.experienceBand);
        if (bounds.maxExclusive !== null) {
          conditions.push(
            sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric >= ${bounds.minInclusive} AND ${candidates.totalExperienceYears}::numeric < ${bounds.maxExclusive}`,
          );
        } else {
          conditions.push(
            sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric >= ${bounds.minInclusive}`,
          );
        }
      }
      if (query.employmentPreferences && query.employmentPreferences.length > 0) {
        const prefLiterals = sql.join(
          query.employmentPreferences.map((p) => sql`${p}`),
          sql`, `,
        );
        conditions.push(sql`${candidates.employmentPreferences} && ARRAY[${prefLiterals}]::text[]`);
      }
      if (query.skills && query.skills.length > 0) {
        for (const skillName of query.skills) {
          const normalized = skillName.toLowerCase();
          conditions.push(
            sql`EXISTS (
              SELECT 1 FROM candidate_skills cs
              INNER JOIN skills s ON s.id = cs.skill_id
              WHERE cs.candidate_id = ${candidates.id}
                AND lower(s.name) = ${normalized}
            )`,
          );
        }
      }
      if (query.suitabilityStatus) {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM resume_versions rv
            WHERE rv.candidate_id = ${candidates.id}
              AND rv.parse_status <> 'PENDING_UPLOAD'
              AND rv.suitability_status = ${query.suitabilityStatus}
          )`,
        );
      }
      if (query.uploadedBy) {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM resume_versions rv
            WHERE rv.candidate_id = ${candidates.id}
              AND rv.parse_status <> 'PENDING_UPLOAD'
              AND rv.uploaded_by = ${query.uploadedBy}
          )`,
        );
      }
      if (query.q) {
        const pattern = `%${query.q}%`;
        const searchOr = or(
          ilike(candidates.fullName, pattern),
          ilike(candidates.primaryEmail, pattern),
          ilike(candidates.currentTitle, pattern),
          ilike(candidates.currentCompany, pattern),
        );
        if (searchOr) conditions.push(searchOr);
      }
      const cursor = decodeCursor(query.cursor);
      if (cursor) {
        conditions.push(
          sql`(${candidates.updatedAt}, ${candidates.id}) < (${cursor.updatedAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
        );
      }

      const rows = await db
        .select({
          id: candidates.id,
          fullName: candidates.fullName,
          primaryEmail: candidates.primaryEmail,
          phoneE164: candidates.phoneE164,
          locationCity: candidates.locationCity,
          locationCountry: candidates.locationCountry,
          currentTitle: candidates.currentTitle,
          currentCompany: candidates.currentCompany,
          totalExperienceYears: candidates.totalExperienceYears,
          noticePeriodDays: candidates.noticePeriodDays,
          expectedCompensation: candidates.expectedCompensation,
          compensationCurrency: candidates.compensationCurrency,
          workAuthorization: candidates.workAuthorization,
          employmentPreferences: candidates.employmentPreferences,
          availabilityDate: candidates.availabilityDate,
          availabilityStatus: candidates.availabilityStatus,
          isBench: candidates.isBench,
          benchStartDate: candidates.benchStartDate,
          benchNotes: candidates.benchNotes,
          linkedinUrl: candidates.linkedinUrl,
          status: candidates.status,
          currentResumeVersionId: candidates.currentResumeVersionId,
          createdBy: candidates.createdBy,
          createdByName: users.fullName,
          updatedBy: candidates.updatedBy,
          createdAt: candidates.createdAt,
          updatedAt: candidates.updatedAt,
        })
        .from(candidates)
        .leftJoin(users, eq(candidates.createdBy, users.id))
        .where(and(...conditions))
        .orderBy(desc(candidates.updatedAt), desc(candidates.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
      const items = await hydrateCandidates(
        pageRows.map((r) => ({
          ...r,
          employmentPreferences: (r.employmentPreferences ?? []) as EmploymentPreference[],
          availabilityStatus: r.availabilityStatus as AvailabilityStatus,
          status: r.status as CandidateStatus,
        })),
      );
      const last = pageRows[pageRows.length - 1];
      return {
        items,
        nextCursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
      };
    },

    async findById(candidateId) {
      const db = getDb();
      const rows = await db
        .select({
          id: candidates.id,
          fullName: candidates.fullName,
          primaryEmail: candidates.primaryEmail,
          phoneE164: candidates.phoneE164,
          locationCity: candidates.locationCity,
          locationCountry: candidates.locationCountry,
          currentTitle: candidates.currentTitle,
          currentCompany: candidates.currentCompany,
          totalExperienceYears: candidates.totalExperienceYears,
          noticePeriodDays: candidates.noticePeriodDays,
          expectedCompensation: candidates.expectedCompensation,
          compensationCurrency: candidates.compensationCurrency,
          workAuthorization: candidates.workAuthorization,
          employmentPreferences: candidates.employmentPreferences,
          availabilityDate: candidates.availabilityDate,
          availabilityStatus: candidates.availabilityStatus,
          isBench: candidates.isBench,
          benchStartDate: candidates.benchStartDate,
          benchNotes: candidates.benchNotes,
          linkedinUrl: candidates.linkedinUrl,
          status: candidates.status,
          currentResumeVersionId: candidates.currentResumeVersionId,
          createdBy: candidates.createdBy,
          createdByName: users.fullName,
          updatedBy: candidates.updatedBy,
          createdAt: candidates.createdAt,
          updatedAt: candidates.updatedAt,
        })
        .from(candidates)
        .leftJoin(users, eq(candidates.createdBy, users.id))
        .where(and(eq(candidates.id, candidateId), isNull(candidates.deletedAt)))
        .limit(1);

      const row = rows[0];
      if (!row) return null;
      const [hydrated] = await hydrateCandidates([
        {
          ...row,
          employmentPreferences: (row.employmentPreferences ?? []) as EmploymentPreference[],
          availabilityStatus: row.availabilityStatus as AvailabilityStatus,
          status: row.status as CandidateStatus,
        },
      ]);
      return hydrated ?? null;
    },

    async create(input, actorId) {
      const db = getDb();
      const createdId = await db.transaction(async (tx) => {
        if (input.primaryEmail) {
          const [dup] = await tx
            .select({ id: candidates.id })
            .from(candidates)
            .where(
              and(
                sql`lower(${candidates.primaryEmail}) = lower(${input.primaryEmail})`,
                isNull(candidates.deletedAt),
              ),
            )
            .limit(1);
          if (dup) {
            throw new ConflictError("A candidate with this email already exists.");
          }
        }

        const [inserted] = await tx
          .insert(candidates)
          .values({
            fullName: input.fullName,
            primaryEmail: input.primaryEmail ?? null,
            phoneE164: input.phoneE164 ?? null,
            locationCity: input.locationCity ?? null,
            locationCountry: input.locationCountry ?? null,
            currentTitle: input.currentTitle ?? null,
            currentCompany: input.currentCompany ?? null,
            totalExperienceYears:
              input.totalExperienceYears !== undefined ? String(input.totalExperienceYears) : null,
            noticePeriodDays: input.noticePeriodDays ?? null,
            expectedCompensation:
              input.expectedCompensation !== undefined ? String(input.expectedCompensation) : null,
            compensationCurrency: input.compensationCurrency ?? null,
            workAuthorization: input.workAuthorization ?? null,
            employmentPreferences: input.employmentPreferences ?? [],
            availabilityDate: input.availabilityDate ?? null,
            availabilityStatus: input.availabilityStatus ?? "UNKNOWN",
            isBench: input.isBench ?? false,
            benchStartDate: input.benchStartDate ?? null,
            benchNotes: input.benchNotes ?? null,
            linkedinUrl: input.linkedinUrl ?? null,
            createdBy: actorId,
            updatedBy: actorId,
          })
          .returning({ id: candidates.id });

        if (!inserted) throw new Error("Failed to insert candidate.");

        if (input.skills && input.skills.length > 0) {
          await upsertCandidateSkills(tx, inserted.id, input.skills);
        }
        return inserted.id;
      });

      const created = await this.findById(createdId);
      if (!created) throw new Error("Failed to load created candidate.");
      return created;
    },

    async update(candidateId, input, actorId) {
      const db = getDb();
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: candidates.id })
          .from(candidates)
          .where(and(eq(candidates.id, candidateId), isNull(candidates.deletedAt)))
          .limit(1);
        if (!existing) throw new NotFoundError("Candidate not found.");

        if (input.primaryEmail) {
          const [dup] = await tx
            .select({ id: candidates.id })
            .from(candidates)
            .where(
              and(
                sql`lower(${candidates.primaryEmail}) = lower(${input.primaryEmail})`,
                isNull(candidates.deletedAt),
                sql`${candidates.id} <> ${candidateId}`,
              ),
            )
            .limit(1);
          if (dup) throw new ConflictError("Another candidate already uses this email.");
        }

        await tx
          .update(candidates)
          .set({
            ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
            ...(input.primaryEmail !== undefined ? { primaryEmail: input.primaryEmail } : {}),
            ...(input.phoneE164 !== undefined ? { phoneE164: input.phoneE164 } : {}),
            ...(input.locationCity !== undefined ? { locationCity: input.locationCity } : {}),
            ...(input.locationCountry !== undefined
              ? { locationCountry: input.locationCountry }
              : {}),
            ...(input.currentTitle !== undefined ? { currentTitle: input.currentTitle } : {}),
            ...(input.currentCompany !== undefined ? { currentCompany: input.currentCompany } : {}),
            ...(input.totalExperienceYears !== undefined
              ? {
                  totalExperienceYears:
                    input.totalExperienceYears !== null ? String(input.totalExperienceYears) : null,
                }
              : {}),
            ...(input.noticePeriodDays !== undefined
              ? { noticePeriodDays: input.noticePeriodDays }
              : {}),
            ...(input.expectedCompensation !== undefined
              ? {
                  expectedCompensation:
                    input.expectedCompensation !== null ? String(input.expectedCompensation) : null,
                }
              : {}),
            ...(input.compensationCurrency !== undefined
              ? { compensationCurrency: input.compensationCurrency }
              : {}),
            ...(input.workAuthorization !== undefined
              ? { workAuthorization: input.workAuthorization }
              : {}),
            ...(input.employmentPreferences !== undefined
              ? { employmentPreferences: input.employmentPreferences }
              : {}),
            ...(input.availabilityDate !== undefined
              ? { availabilityDate: input.availabilityDate }
              : {}),
            ...(input.availabilityStatus !== undefined
              ? { availabilityStatus: input.availabilityStatus }
              : {}),
            ...(input.isBench !== undefined ? { isBench: input.isBench } : {}),
            ...(input.benchStartDate !== undefined ? { benchStartDate: input.benchStartDate } : {}),
            ...(input.benchNotes !== undefined ? { benchNotes: input.benchNotes } : {}),
            ...(input.linkedinUrl !== undefined ? { linkedinUrl: input.linkedinUrl } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            updatedBy: actorId,
            updatedAt: new Date(),
          })
          .where(eq(candidates.id, candidateId));

        if (input.skills !== undefined) {
          await upsertCandidateSkills(tx, candidateId, input.skills);
        }
      });

      const updated = await this.findById(candidateId);
      if (!updated) throw new NotFoundError("Candidate not found.");
      return updated;
    },

    async softDelete(candidateId, actorId) {
      const db = getDb();
      const [updated] = await db
        .update(candidates)
        .set({
          deletedAt: new Date(),
          status: "ARCHIVED",
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(and(eq(candidates.id, candidateId), isNull(candidates.deletedAt)))
        .returning({ id: candidates.id });
      if (!updated) throw new NotFoundError("Candidate not found.");
    },

    async findDuplicates(input) {
      const db = getDb();
      const matchMap = new Map<string, DuplicateMatch>();

      const addMatch = (
        row: {
          id: string;
          fullName: string;
          primaryEmail: string | null;
          phoneE164: string | null;
        },
        reason: "EMAIL" | "PHONE" | "RESUME_SHA256",
      ) => {
        const existing = matchMap.get(row.id);
        if (existing) {
          if (!existing.matchReasons.includes(reason)) existing.matchReasons.push(reason);
        } else {
          matchMap.set(row.id, {
            candidateId: row.id,
            fullName: row.fullName,
            primaryEmail: row.primaryEmail,
            phoneE164: row.phoneE164,
            matchReasons: [reason],
          });
        }
      };

      if (input.primaryEmail) {
        const rows = await db
          .select({
            id: candidates.id,
            fullName: candidates.fullName,
            primaryEmail: candidates.primaryEmail,
            phoneE164: candidates.phoneE164,
          })
          .from(candidates)
          .where(
            and(
              sql`lower(${candidates.primaryEmail}) = lower(${input.primaryEmail})`,
              isNull(candidates.deletedAt),
            ),
          );
        for (const row of rows) addMatch(row, "EMAIL");
      }

      if (input.phoneE164) {
        const rows = await db
          .select({
            id: candidates.id,
            fullName: candidates.fullName,
            primaryEmail: candidates.primaryEmail,
            phoneE164: candidates.phoneE164,
          })
          .from(candidates)
          .where(and(eq(candidates.phoneE164, input.phoneE164), isNull(candidates.deletedAt)));
        for (const row of rows) addMatch(row, "PHONE");
      }

      if (input.sha256Hash) {
        const rows = await db
          .select({
            id: candidates.id,
            fullName: candidates.fullName,
            primaryEmail: candidates.primaryEmail,
            phoneE164: candidates.phoneE164,
          })
          .from(resumeVersions)
          .innerJoin(candidates, eq(resumeVersions.candidateId, candidates.id))
          .where(
            and(eq(resumeVersions.sha256Hash, input.sha256Hash), isNull(candidates.deletedAt)),
          );
        for (const row of rows) addMatch(row, "RESUME_SHA256");
      }

      return Array.from(matchMap.values());
    },

    async listNotes(candidateId) {
      const db = getDb();
      const rows = await db
        .select({
          id: candidateNotes.id,
          candidateId: candidateNotes.candidateId,
          authorId: candidateNotes.authorId,
          authorName: users.fullName,
          visibility: candidateNotes.visibility,
          body: candidateNotes.body,
          createdAt: candidateNotes.createdAt,
        })
        .from(candidateNotes)
        .leftJoin(users, eq(candidateNotes.authorId, users.id))
        .where(eq(candidateNotes.candidateId, candidateId))
        .orderBy(desc(candidateNotes.createdAt));

      return rows.map((r) => ({ ...r, visibility: r.visibility as NoteVisibility }));
    },

    async addNote(candidateId, input, authorId) {
      const db = getDb();
      const [inserted] = await db
        .insert(candidateNotes)
        .values({
          candidateId,
          authorId,
          visibility: input.visibility,
          body: input.body,
        })
        .returning({
          id: candidateNotes.id,
          candidateId: candidateNotes.candidateId,
          authorId: candidateNotes.authorId,
          visibility: candidateNotes.visibility,
          body: candidateNotes.body,
          createdAt: candidateNotes.createdAt,
        });

      if (!inserted) throw new Error("Failed to add note.");
      return {
        ...inserted,
        authorName: null,
        visibility: inserted.visibility as NoteVisibility,
      };
    },

    async mergeCandidates({ sourceCandidateId, targetCandidateId, actorId, reason }) {
      const db = getDb();
      return db.transaction(async (tx) => {
        // Lock both active candidate rows in deterministic UUID order to prevent deadlocks
        // and concurrent version_number collisions during merges/uploads.
        const orderedIds = [sourceCandidateId, targetCandidateId].sort();
        const lockedRows = await tx
          .select({ id: candidates.id })
          .from(candidates)
          .where(and(inArray(candidates.id, orderedIds), isNull(candidates.deletedAt)))
          .orderBy(candidates.id)
          .for("update");
        if (lockedRows.length !== 2) {
          throw new NotFoundError("Source or target candidate not found.");
        }

        // Preserve original uploaded_by attribution while re-versioning onto target candidate.
        const maxVerRows = await tx
          .select({ maxVer: sql<number>`coalesce(max(${resumeVersions.versionNumber}), 0)::int` })
          .from(resumeVersions)
          .where(eq(resumeVersions.candidateId, targetCandidateId));
        let nextVersion = (maxVerRows[0]?.maxVer ?? 0) + 1;

        const sourceResumes = await tx
          .select({ id: resumeVersions.id })
          .from(resumeVersions)
          .where(eq(resumeVersions.candidateId, sourceCandidateId));

        for (const resume of sourceResumes) {
          await tx
            .update(resumeVersions)
            .set({ candidateId: targetCandidateId, versionNumber: nextVersion })
            .where(eq(resumeVersions.id, resume.id));
          await tx.insert(resumeEvents).values({
            resumeVersionId: resume.id,
            eventType: "TRANSFERRED_ON_MERGE",
            actorId,
            metadata: {
              fromCandidateId: sourceCandidateId,
              toCandidateId: targetCandidateId,
              reason,
            },
          });
          nextVersion += 1;
        }

        const notesUpdated = await tx
          .update(candidateNotes)
          .set({ candidateId: targetCandidateId })
          .where(eq(candidateNotes.candidateId, sourceCandidateId))
          .returning({ id: candidateNotes.id });

        const sourceSkills = await tx
          .select({
            skillId: candidateSkills.skillId,
            yearsExperience: candidateSkills.yearsExperience,
            source: candidateSkills.source,
            confidence: candidateSkills.confidence,
          })
          .from(candidateSkills)
          .where(eq(candidateSkills.candidateId, sourceCandidateId));

        let transferredSkills = 0;
        for (const skill of sourceSkills) {
          const inserted = await tx
            .insert(candidateSkills)
            .values({ candidateId: targetCandidateId, ...skill })
            .onConflictDoNothing()
            .returning({ skillId: candidateSkills.skillId });
          if (inserted.length > 0) {
            transferredSkills += 1;
          }
        }

        const sourceSubmissions = await tx
          .select({ id: submissions.id, jobId: submissions.jobId, isActive: submissions.isActive })
          .from(submissions)
          .where(eq(submissions.candidateId, sourceCandidateId));
        if (sourceSubmissions.length > 0) {
          const targetActiveJobs = new Set(
            (
              await tx
                .select({ jobId: submissions.jobId })
                .from(submissions)
                .where(
                  and(
                    eq(submissions.candidateId, targetCandidateId),
                    eq(submissions.isActive, true),
                  ),
                )
            ).map((s) => s.jobId),
          );
          const conflicting = sourceSubmissions.some(
            (s) => s.isActive && targetActiveJobs.has(s.jobId),
          );
          if (conflicting) {
            throw new ConflictError(
              "Cannot merge candidates with active submissions on the same job. Close one submission first.",
            );
          }
          await tx
            .update(submissions)
            .set({ candidateId: targetCandidateId, updatedAt: new Date() })
            .where(eq(submissions.candidateId, sourceCandidateId));
        }

        await tx
          .update(candidates)
          .set({
            mergedIntoCandidateId: targetCandidateId,
            status: "ARCHIVED",
            deletedAt: new Date(),
            updatedBy: actorId,
            updatedAt: new Date(),
          })
          .where(eq(candidates.id, sourceCandidateId));

        return {
          transferredResumes: sourceResumes.length,
          transferredNotes: notesUpdated.length,
          transferredSkills,
        };
      });
    },
  };
}
