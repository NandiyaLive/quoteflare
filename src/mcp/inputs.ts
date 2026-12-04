import { z } from 'zod'
import { dateSchema } from '#/lib/invoices'
import { MAX_PAGE_SIZE } from '#/lib/list-filters'

/** Input fields that several tools declare. */
export const pageShape = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .describe('Rows to return. Defaults to 25.'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Rows to skip, for the next page.'),
}

export const queryInput = (of: string) =>
  z.string().max(100).optional().describe(`Part of ${of}. Ignores case.`)

export const dateInput = (description: string) =>
  dateSchema.optional().describe(`${description} YYYY-MM-DD, inclusive.`)

export const idInput = (description: string) =>
  z.string().min(1).max(64).describe(description)

export const byId = (description: string) =>
  z.strictObject({ id: idInput(description) })
