import "server-only";

import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { candidates, jobs, offers, onboardingRecords, submissions, users } from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type {
  CreateOfferInput,
  CreateOnboardingInput,
  OfferStatus,
  OnboardingStatus,
  UpdateOfferInput,
  UpdateOnboardingInput,
} from "@/modules/hr/schemas";

export interface OfferSummary {
  id: string;
  submissionId: string;
  candidateId: string;
  candidateName: string | null;
  jobId: string;
  jobCode: string | null;
  jobTitle: string | null;
  currency: string;
  baseCompensation: string | null;
  compensationDetails: Record<string, unknown>;
  startDate: string | null;
  status: OfferStatus;
  notes: string | null;
  approvedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OnboardingSummary {
  id: string;
  offerId: string;
  candidateId: string;
  candidateName: string | null;
  employeeCode: string | null;
  hrOwnerId: string;
  hrOwnerName: string | null;
  checklist: Array<{ item: string; completed: boolean }>;
  status: OnboardingStatus;
  joinedAt: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface HrRepository {
  listOffers(): Promise<OfferSummary[]>;
  createOffer(input: CreateOfferInput, actorId: string): Promise<OfferSummary>;
  updateOffer(offerId: string, input: UpdateOfferInput, actorId: string): Promise<OfferSummary>;
  listOnboarding(): Promise<OnboardingSummary[]>;
  createOnboarding(input: CreateOnboardingInput, actorId: string): Promise<OnboardingSummary>;
  updateOnboarding(
    onboardingId: string,
    input: UpdateOnboardingInput,
    actorId: string,
  ): Promise<OnboardingSummary>;
}

const OFFER_SELECT = {
  id: offers.id,
  submissionId: offers.submissionId,
  candidateId: offers.candidateId,
  candidateName: candidates.fullName,
  jobId: offers.jobId,
  jobCode: jobs.jobCode,
  jobTitle: jobs.title,
  currency: offers.currency,
  baseCompensation: offers.baseCompensation,
  compensationDetails: offers.compensationDetails,
  startDate: offers.startDate,
  status: offers.status,
  notes: offers.notes,
  approvedBy: offers.approvedBy,
  createdAt: offers.createdAt,
  updatedAt: offers.updatedAt,
};

export function createDrizzleHrRepository(): HrRepository {
  return {
    async listOffers() {
      const db = getDb();
      const rows = await db
        .select(OFFER_SELECT)
        .from(offers)
        .innerJoin(candidates, eq(offers.candidateId, candidates.id))
        .innerJoin(jobs, eq(offers.jobId, jobs.id))
        .orderBy(desc(offers.updatedAt))
        .limit(100);
      return rows.map((r) => ({ ...r, status: r.status as OfferStatus }));
    },

    async createOffer(input, actorId) {
      const db = getDb();
      const offerId = await db.transaction(async (tx) => {
        const [sub] = await tx
          .select({
            id: submissions.id,
            candidateId: submissions.candidateId,
            jobId: submissions.jobId,
          })
          .from(submissions)
          .where(eq(submissions.id, input.submissionId))
          .for("update")
          .limit(1);
        if (!sub) throw new NotFoundError("Submission not found.");

        const [existing] = await tx
          .select({ id: offers.id })
          .from(offers)
          .where(eq(offers.submissionId, input.submissionId))
          .limit(1);
        if (existing) {
          throw new ConflictError("An offer already exists for this submission.");
        }

        const [inserted] = await tx
          .insert(offers)
          .values({
            submissionId: sub.id,
            candidateId: sub.candidateId,
            jobId: sub.jobId,
            currency: input.currency,
            baseCompensation:
              input.baseCompensation != null ? String(input.baseCompensation) : null,
            compensationDetails: input.compensationDetails,
            startDate: input.startDate ?? null,
            status: "DRAFT",
            notes: input.notes ?? null,
            createdBy: actorId,
            updatedBy: actorId,
          })
          .returning({ id: offers.id });
        if (!inserted) throw new Error("Failed to create offer.");
        return inserted.id;
      });

      const list = await this.listOffers();
      const created = list.find((o) => o.id === offerId);
      if (!created) throw new Error("Failed to load created offer.");
      return created;
    },

    async updateOffer(offerId, input, actorId) {
      const db = getDb();
      const [updated] = await db
        .update(offers)
        .set({
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.baseCompensation !== undefined
            ? {
                baseCompensation:
                  input.baseCompensation != null ? String(input.baseCompensation) : null,
              }
            : {}),
          ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.status === "EXTENDED" ? { approvedBy: actorId } : {}),
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(offers.id, offerId))
        .returning({ id: offers.id });
      if (!updated) throw new NotFoundError("Offer not found.");

      const list = await this.listOffers();
      const found = list.find((o) => o.id === offerId);
      if (!found) throw new NotFoundError("Offer not found.");
      return found;
    },

    async listOnboarding() {
      const db = getDb();
      const rows = await db
        .select({
          id: onboardingRecords.id,
          offerId: onboardingRecords.offerId,
          candidateId: onboardingRecords.candidateId,
          candidateName: candidates.fullName,
          employeeCode: onboardingRecords.employeeCode,
          hrOwnerId: onboardingRecords.hrOwnerId,
          hrOwnerName: users.fullName,
          checklist: onboardingRecords.checklist,
          status: onboardingRecords.status,
          joinedAt: onboardingRecords.joinedAt,
          notes: onboardingRecords.notes,
          createdAt: onboardingRecords.createdAt,
          updatedAt: onboardingRecords.updatedAt,
        })
        .from(onboardingRecords)
        .innerJoin(candidates, eq(onboardingRecords.candidateId, candidates.id))
        .leftJoin(users, eq(onboardingRecords.hrOwnerId, users.id))
        .orderBy(desc(onboardingRecords.updatedAt))
        .limit(100);
      return rows.map((r) => ({ ...r, status: r.status as OnboardingStatus }));
    },

    async createOnboarding(input, actorId) {
      const db = getDb();
      const onboardingId = await db.transaction(async (tx) => {
        const [offer] = await tx
          .select({ id: offers.id, candidateId: offers.candidateId, status: offers.status })
          .from(offers)
          .where(eq(offers.id, input.offerId))
          .for("update")
          .limit(1);
        if (!offer) throw new NotFoundError("Offer not found.");
        if (offer.status !== "ACCEPTED") {
          throw new ConflictError("Onboarding can only start after an offer is ACCEPTED.");
        }

        const [existing] = await tx
          .select({ id: onboardingRecords.id })
          .from(onboardingRecords)
          .where(eq(onboardingRecords.offerId, input.offerId))
          .limit(1);
        if (existing) {
          throw new ConflictError("Onboarding record already exists for this offer.");
        }

        const seqResult = await tx.execute<{ next_num: string }>(
          sql`SELECT nextval('employee_code_seq')::text AS next_num`,
        );
        const employeeCode = `STS-EMP-${String(seqResult.rows[0]?.next_num ?? "1").padStart(4, "0")}`;

        const [inserted] = await tx
          .insert(onboardingRecords)
          .values({
            offerId: offer.id,
            candidateId: offer.candidateId,
            employeeCode,
            hrOwnerId: input.hrOwnerId ?? actorId,
            checklist: input.checklist,
            status: "PRE_BOARDING",
            notes: input.notes ?? null,
            createdBy: actorId,
            updatedBy: actorId,
          })
          .returning({ id: onboardingRecords.id });
        if (!inserted) throw new Error("Failed to create onboarding record.");
        return inserted.id;
      });

      const list = await this.listOnboarding();
      const created = list.find((r) => r.id === onboardingId);
      if (!created) throw new Error("Failed to load onboarding record.");
      return created;
    },

    async updateOnboarding(onboardingId, input, actorId) {
      const db = getDb();
      const [updated] = await db
        .update(onboardingRecords)
        .set({
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.checklist !== undefined ? { checklist: input.checklist } : {}),
          ...(input.joinedAt !== undefined ? { joinedAt: input.joinedAt } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(onboardingRecords.id, onboardingId))
        .returning({ id: onboardingRecords.id });
      if (!updated) throw new NotFoundError("Onboarding record not found.");

      const list = await this.listOnboarding();
      const found = list.find((r) => r.id === onboardingId);
      if (!found) throw new NotFoundError("Onboarding record not found.");
      return found;
    },
  };
}
