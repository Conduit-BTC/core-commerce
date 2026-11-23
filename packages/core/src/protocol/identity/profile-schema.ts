// Zod schemas for the kind-0 profile and the profile edit form.
import { z } from "zod"
import { normalizePublicMediaUrl } from "../network"

const publicMediaUrlSchema = z
  .string()
  .refine(
    (value) => normalizePublicMediaUrl(value) !== null,
    "URL must use a public http or https destination"
  )

/**
 * Profile schema
 */
export const profileSchema = z.object({
  pubkey: z.string(),
  name: z.string().optional(),
  displayName: z.string().optional(),
  about: z.string().optional(),
  picture: publicMediaUrlSchema.optional(),
  banner: publicMediaUrlSchema.optional(),
  nip05: z.string().optional(),
  lud16: z.string().optional(),
  website: z.string().url().optional(),
})

export type ProfileSchema = z.infer<typeof profileSchema>

/** Longest value, in UTF-16 code units, the profile form accepts per field. */
export const PROFILE_FIELD_MAX_LENGTHS = {
  name: 50,
  displayName: 100,
  about: 500,
  nip05: 100,
  lud16: 100,
} as const

/**
 * Profile form schema — allows empty strings so users can clear fields.
 */
export const profileFormSchema = z.object({
  name: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.name)
    .optional()
    .or(z.literal("")),
  displayName: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.displayName)
    .optional()
    .or(z.literal("")),
  about: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.about)
    .optional()
    .or(z.literal("")),
  picture: publicMediaUrlSchema.optional().or(z.literal("")),
  banner: publicMediaUrlSchema.optional().or(z.literal("")),
  nip05: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.nip05)
    .optional()
    .or(z.literal("")),
  lud16: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.lud16)
    .optional()
    .or(z.literal("")),
  website: z.string().url().optional().or(z.literal("")),
})

export type ProfileFormValues = z.infer<typeof profileFormSchema>
