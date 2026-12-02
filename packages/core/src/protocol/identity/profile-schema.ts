// Zod schemas for the kind-0 profile and the profile edit form.
import { z } from "zod"
import { normalizePublicMediaUrl } from "../network"
import { PROFILE_FIELD_MAX_LENGTHS } from "../limits"

const publicMediaUrlSchema = z
  .string()
  .refine(
    (value) => normalizePublicMediaUrl(value) !== null,
    "URL must use a public http or https destination"
  )

/** Longest value, in UTF-16 code units, the profile form accepts per field (a ceiling in ../limits). */
export { PROFILE_FIELD_MAX_LENGTHS }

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
