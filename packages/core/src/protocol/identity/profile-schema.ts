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

/**
 * Profile form schema — allows empty strings so users can clear fields.
 */
export const profileFormSchema = z.object({
  name: z.string().max(50).optional().or(z.literal("")),
  displayName: z.string().max(100).optional().or(z.literal("")),
  about: z.string().max(500).optional().or(z.literal("")),
  picture: publicMediaUrlSchema.optional().or(z.literal("")),
  banner: publicMediaUrlSchema.optional().or(z.literal("")),
  nip05: z.string().max(100).optional().or(z.literal("")),
  lud16: z.string().max(100).optional().or(z.literal("")),
  website: z.string().url().optional().or(z.literal("")),
})

export type ProfileFormValues = z.infer<typeof profileFormSchema>
