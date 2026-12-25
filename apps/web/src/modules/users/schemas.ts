import { z } from "zod";
import { ROLES } from "@/lib/constants/roles";

export const roleCodeSchema = z.enum(ROLES);

export const createUserSchema = z
  .object({
    identityUid: z.string().trim().min(6).max(128),
    email: z
      .string()
      .trim()
      .email()
      .transform((v) => v.toLowerCase()),
    fullName: z.string().trim().min(2).max(120),
    department: z.string().trim().max(100).optional(),
    role: roleCodeSchema,
    emailVerified: z.boolean().default(false),
  })
  .strict();

export const updateUserSchema = z
  .object({
    role: roleCodeSchema.optional(),
    isActive: z.boolean().optional(),
    department: z.string().trim().max(100).nullable().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.role !== undefined || data.isActive !== undefined || data.department !== undefined,
    "At least one field (role, isActive, department) must be provided.",
  );

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
