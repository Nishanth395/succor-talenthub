import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import type { HrRepository, OfferSummary, OnboardingSummary } from "@/modules/hr/repository";
import type {
  CreateOfferInput,
  CreateOnboardingInput,
  UpdateOfferInput,
  UpdateOnboardingInput,
} from "@/modules/hr/schemas";

export interface HrServiceDeps {
  repository: HrRepository;
  auditWriter: AuditLogWriter;
}

/**
 * HR & Workforce Management service.
 * Strictly restricted to HR and SUPER_ADMIN roles.
 * Compensation figures are never dumped into audit logs.
 */
export function createHrService(deps: HrServiceDeps) {
  return {
    async listOffers(actor: AuthenticatedActor): Promise<OfferSummary[]> {
      assertAuthorized(actor, "hr:read");
      return deps.repository.listOffers();
    },

    async createOffer(
      actor: AuthenticatedActor,
      input: CreateOfferInput,
      requestId: string,
    ): Promise<OfferSummary> {
      assertAuthorized(actor, "hr:write");
      const created = await deps.repository.createOffer(input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "OFFER_CREATED",
        entityType: "offer",
        entityId: created.id,
        requestId,
        changes: {
          submissionId: created.submissionId,
          status: created.status,
          currency: created.currency,
          // Never write raw compensation values into audit_logs.
          compensationUpdated: input.baseCompensation != null,
        },
      });
      return created;
    },

    async updateOffer(
      actor: AuthenticatedActor,
      offerId: string,
      input: UpdateOfferInput,
      requestId: string,
    ): Promise<OfferSummary> {
      assertAuthorized(actor, "hr:write");
      const updated = await deps.repository.updateOffer(offerId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "OFFER_UPDATED",
        entityType: "offer",
        entityId: offerId,
        requestId,
        changes: {
          status: updated.status,
          updatedFields: Object.keys(input).filter((k) => k !== "baseCompensation"),
          compensationUpdated: input.baseCompensation !== undefined,
        },
      });
      return updated;
    },

    async listOnboarding(actor: AuthenticatedActor): Promise<OnboardingSummary[]> {
      assertAuthorized(actor, "hr:read");
      return deps.repository.listOnboarding();
    },

    async createOnboarding(
      actor: AuthenticatedActor,
      input: CreateOnboardingInput,
      requestId: string,
    ): Promise<OnboardingSummary> {
      assertAuthorized(actor, "hr:write");
      const created = await deps.repository.createOnboarding(input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ONBOARDING_CREATED",
        entityType: "onboarding_record",
        entityId: created.id,
        requestId,
        changes: {
          offerId: created.offerId,
          employeeCode: created.employeeCode,
          status: created.status,
        },
      });
      return created;
    },

    async updateOnboarding(
      actor: AuthenticatedActor,
      onboardingId: string,
      input: UpdateOnboardingInput,
      requestId: string,
    ): Promise<OnboardingSummary> {
      assertAuthorized(actor, "hr:write");
      const updated = await deps.repository.updateOnboarding(onboardingId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "ONBOARDING_UPDATED",
        entityType: "onboarding_record",
        entityId: onboardingId,
        requestId,
        changes: { status: updated.status, updatedFields: Object.keys(input) },
      });
      return updated;
    },
  };
}
