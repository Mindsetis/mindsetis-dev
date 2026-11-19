/**
 * "Didn't find what you're looking for?" — the request form at the bottom of the catalog
 * (`/explore`, Figma `1532:19385` / `1796:40729`). Shared by the form (`zodResolver`) and the
 * `submitCatalogRequest` Server Action, which writes `catalog_requests`
 * (`20261118100000_catalog_requests.sql`). Open to guests.
 *
 * Required: the request and an email (the team answers by email or the social profile — the
 * design's thank-you text says so). The LinkedIn / Instagram profile is optional: an http(s)
 * link (a bare `linkedin.com/in/…` gets `https://`) or an `@handle`.
 */
import { z } from 'zod';

import { emailSchema } from './common';
import { vmsg } from './messages';

export const MAX_CATALOG_REQUEST_LENGTH = 2000;
export const MAX_CATALOG_SOCIAL_LENGTH = 300;
/** The catalog address sent along (tab, search, filters); re-parsed by the action. */
export const MAX_CATALOG_CONTEXT_LENGTH = 600;

/** Same idea as the other public forms: a submit within 2s of the form appearing wasn't typed. */
export const MIN_CATALOG_REQUEST_ELAPSED_MS = 2_000;

const HANDLE = /^@[A-Za-z0-9._]{1,60}$/;

/** `https://…` (or `http://…`) with a host that has a dot; anything else is not a link. */
function isWebLink(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

/**
 * An `@handle` as typed, or a link normalized to an absolute http(s) URL. Blank → `undefined`,
 * so "not given" is stored as NULL.
 */
const socialProfileField = z
  .string()
  .trim()
  .max(MAX_CATALOG_SOCIAL_LENGTH, vmsg('socialProfileMax', { max: MAX_CATALOG_SOCIAL_LENGTH }))
  .transform((value) => {
    if (!value) return undefined;
    if (value.startsWith('@')) return value;
    return /^https?:\/\//i.test(value) ? value : `https://${value}`;
  })
  .refine(
    (value) => value === undefined || HANDLE.test(value) || (!/\s/.test(value) && isWebLink(value)),
    { message: vmsg('socialProfileInvalid') },
  )
  // Checked again AFTER the `https://` prefix: the column holds at most this many characters, so
  // a scheme-less link just under the limit must fail here, under the field, not in the database.
  .refine((value) => value === undefined || value.length <= MAX_CATALOG_SOCIAL_LENGTH, {
    message: vmsg('socialProfileMax', { max: MAX_CATALOG_SOCIAL_LENGTH }),
  })
  .optional();

/** The three visible fields — what the form's `zodResolver` checks. */
export const catalogRequestFieldsSchema = z.object({
  request: z
    .string()
    .trim()
    .min(1, vmsg('catalogRequestRequired'))
    .max(
      MAX_CATALOG_REQUEST_LENGTH,
      vmsg('catalogRequestMax', { max: MAX_CATALOG_REQUEST_LENGTH }),
    ),
  email: emailSchema,
  socialProfile: socialProfileField,
});
export type CatalogRequestFields = z.input<typeof catalogRequestFieldsSchema>;

/** What the Server Action accepts: the fields plus context and the bot filters. */
export const catalogRequestSchema = catalogRequestFieldsSchema.extend({
  /** The catalog address the sender was on, e.g. `/explore?tab=members&q=anna`. */
  context: z.string().max(MAX_CATALOG_CONTEXT_LENGTH).optional(),
  /**
   * Honeypot — visually hidden, `tabIndex={-1}`, `aria-hidden`. A non-empty value means a bot;
   * the action then reports success without writing (never a visible validation error).
   */
  website: z.string().max(MAX_CATALOG_SOCIAL_LENGTH).optional(),
  /** Epoch ms when the form mounted (`MIN_CATALOG_REQUEST_ELAPSED_MS`). Forgeable; a cheap filter. */
  formLoadedAt: z.number().int().positive().optional(),
});
export type CatalogRequestInput = z.input<typeof catalogRequestSchema>;
