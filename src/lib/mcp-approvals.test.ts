import { describe, expect, it } from 'vitest'
import {
  approvalReason,
  changedFields,
  fingerprintOf,
  itemLines,
} from './mcp-approvals'

const item = { description: 'Work', quantity: 1, unitPrice: 500, taxable: true }
const content = { items: [item], discount: 0 }
const plain = { notes: '', paymentLink: '' }
const link = 'https://pay.example/1'

describe('approvalReason', () => {
  it.each([
    ['sent', true],
    ['overdue', true],
    ['paid', false],
    ['void', false],
    ['draft', false],
  ] as const)('for an invoice moving to %s', (status, needed) => {
    expect(
      approvalReason('change_invoice_status', { status }, null) !== null,
    ).toBe(needed)
  })

  it('always asks before an advance is marked', () => {
    for (const paid of [true, false]) {
      expect(approvalReason('set_advance_paid', { paid }, null)).not.toBeNull()
    }
  })

  it('asks for a payment link or notes on a draft', () => {
    expect(approvalReason('create_invoice_draft', plain, null)).toBeNull()
    expect(
      approvalReason(
        'create_invoice_draft',
        { ...plain, paymentLink: link },
        null,
      ),
    ).toMatch(/payment link/)
    expect(
      approvalReason('create_invoice_draft', { ...plain, notes: 'Hi' }, null),
    ).toMatch(/notes/)

    const current = { notes: 'Thanks', paymentLink: link }
    expect(approvalReason('update_invoice_draft', current, current)).toBeNull()
    // Changing and clearing both count.
    for (const next of [
      { ...current, notes: '' },
      { ...current, notes: 'Pay account 1' },
      { ...current, paymentLink: '' },
      { ...current, paymentLink: 'https://pay.example/2' },
    ]) {
      expect(
        approvalReason('update_invoice_draft', next, current),
      ).not.toBeNull()
    }
  })

  it('asks when the daily job would email invoices', () => {
    for (const tool of [
      'create_recurring_schedule',
      'update_recurring_schedule',
    ] as const) {
      expect(approvalReason(tool, { autoSend: true }, null)).not.toBeNull()
      expect(approvalReason(tool, { autoSend: false }, null)).toBeNull()
    }
    expect(
      approvalReason('resume_recurring_schedule', null, { autoSend: true }),
    ).not.toBeNull()
    expect(
      approvalReason('resume_recurring_schedule', null, { autoSend: false }),
    ).toBeNull()
    expect(
      approvalReason('restore_client', null, { hasActiveAutoSend: true }),
    ).not.toBeNull()
    expect(
      approvalReason('restore_client', null, { hasActiveAutoSend: false }),
    ).toBeNull()
  })

  it('asks when a client email changes', () => {
    const current = { email: 'a@example.com' }
    expect(approvalReason('update_client', current, current)).toBeNull()
    for (const email of ['b@example.com', '']) {
      expect(approvalReason('update_client', { email }, current)).not.toBeNull()
    }
    expect(
      approvalReason('update_client', current, { email: '' }),
    ).not.toBeNull()
  })

  it.each([
    ['new', false],
    ['dismissed', false],
    ['sent', true],
    ['expired', true],
    ['accepted', true],
  ] as const)('for changed items on a %s quote', (status, needed) => {
    const current = { ...content, status }
    expect(approvalReason('update_quote', content, current)).toBeNull()
    for (const next of [
      { ...content, discount: 1 },
      { ...content, items: [] },
      { ...content, items: [item, item] },
      { ...content, items: [{ ...item, description: 'Other' }] },
      { ...content, items: [{ ...item, quantity: 2 }] },
      { ...content, items: [{ ...item, unitPrice: 1 }] },
      { ...content, items: [{ ...item, taxable: false }] },
    ]) {
      expect(approvalReason('update_quote', next, current) !== null).toBe(
        needed,
      )
    }
  })
})

describe('fingerprintOf', () => {
  it('is the same for the same records and changes with them', async () => {
    const a = await fingerprintOf({ id: '1', notes: 'x' })
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(await fingerprintOf({ id: '1', notes: 'x' })).toBe(a)
    expect(await fingerprintOf({ id: '1', notes: 'y' })).not.toBe(a)
    expect(await fingerprintOf(null)).not.toBe(a)
  })
})

describe('summary text', () => {
  it('keeps only the fields that change', () => {
    expect(
      changedFields([
        ['Email', 'a@x.example', 'b@x.example'],
        ['Name', 'Acme', 'Acme'],
      ]),
    ).toEqual([{ field: 'Email', from: 'a@x.example', to: 'b@x.example' }])
  })

  it('writes one line per item', () => {
    expect(
      itemLines(
        [
          { description: 'Design', quantity: 2, unitPrice: 125050 },
          {
            description: 'Hosting',
            quantity: 1,
            unitPrice: 500,
            taxable: false,
          },
        ],
        (minor) => `LKR ${minor / 100}`,
      ),
    ).toBe('2 × Design at LKR 1250.5\n1 × Hosting at LKR 5, not taxed')
  })
})
