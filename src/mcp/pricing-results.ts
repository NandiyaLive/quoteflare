import type { PricedLine, PricingBreakdown } from '#/lib/pricing'
import { money } from './results'

const lineResult = (line: PricedLine, currency: string) => ({
  name: line.name,
  billing: line.billing,
  quantity: line.quantity,
  unitPrice: money(line.unitPrice, currency),
  options: line.options.map((option) => ({
    name: option.name,
    amount: money(option.amount, currency),
  })),
  amount: money(line.amount, currency),
  taxable: line.taxable,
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
