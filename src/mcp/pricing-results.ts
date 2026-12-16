import type { PricedLine, PricingBreakdown } from '#/lib/pricing'
import { money } from './results'

const lineResult = (line: PricedLine, currency: string, details = false) => ({
  name: line.name,
  ...(details && { details: line.details ?? '' }),
  billing: line.billing,
  quantity: line.quantity,
  unitPrice: money(line.unitPrice, currency),
  options: line.options.map((option) => ({
    name: option.name,
    amount: money(option.amount, currency),
  })),
  amount: money(line.amount, currency),
  taxable: line.taxable,
  // An optional line the client chose when accepting the quote.
  ...(line.extra && { extra: true }),
})

/** One-time lines and totals, with recurring items kept apart. */
export const breakdownResult = (
  breakdown: PricingBreakdown,
  currency: string,
) => ({
  lines: breakdown.lines.map((line) => lineResult(line, currency)),
  subtotal: money(breakdown.subtotal, currency),
  discount: money(breakdown.discountAmount, currency),
  tax: money(breakdown.taxAmount, currency),
  total: money(breakdown.total, currency),
  recurring: {
    lines: breakdown.recurring.lines.map((line) => lineResult(line, currency)),
    subtotal: money(breakdown.recurring.subtotal, currency),
    tax: money(breakdown.recurring.taxAmount, currency),
    total: money(breakdown.recurring.total, currency),
  },
})

/**
 * A stored quote's breakdown: the above, with each line's details text and
 * the optional lines, which no total includes. Lines the client chose from
 * the optional ones when accepting have `extra: true`.
 */
export const quoteBreakdownResult = (
  breakdown: PricingBreakdown,
  currency: string,
) => {
  const base = breakdownResult(breakdown, currency)
  const withDetails = (lines: PricedLine[]) =>
    lines.map((line) => lineResult(line, currency, true))
  return {
    ...base,
    lines: withDetails(breakdown.lines),
    recurring: {
      ...base.recurring,
      lines: withDetails(breakdown.recurring.lines),
    },
    optional: withDetails(breakdown.optional ?? []),
  }
}
