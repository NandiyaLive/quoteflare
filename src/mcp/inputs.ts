import { z } from 'zod'
import { dateSchema } from '#/lib/invoices'
import { MAX_PAGE_SIZE } from '#/lib/list-filters'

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

export const lineItemsInput = (description: string) =>
  z
    .array(
      z.strictObject({
        description: z.string(),
        quantity: z.number().int().describe('A whole number, 1 or higher.'),
        unitPrice: z
          .string()
          .describe('Major units as a decimal string, for example "1250.00".'),
        taxable: z.boolean().optional().describe('Defaults to true.'),
      }),
    )
    .describe(description)

/** `lineItemsInput` with the details shown under each description. */
export const invoiceLineItemsInput = (description: string) =>
  z
    .array(
      lineItemsInput(description).element.extend({
        details: z
          .string()
          .optional()
          .describe('Shown under the description. Defaults to "".'),
      }),
    )
    .describe(description)

/** Line items as the form schemas take them, with quantity as text. */
export const lineItemValues = (
  items: z.output<ReturnType<typeof lineItemsInput>>,
) =>
  items.map((item) => ({
    ...item,
    quantity: String(item.quantity),
    taxable: item.taxable ?? true,
  }))
