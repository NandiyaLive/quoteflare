import type { LeadStatus } from '#/db/schema'
import { STEP_ACTIONS, type LeadActionInput } from '#/lib/lead-inputs'
import { isOpenLead, shouldOfferClose } from '#/lib/leads'
import { Button } from '@/components/ui/button'

type ButtonLead = {
  id: string
  handle: string
  status: LeadStatus
  followUps: number
  unseenChecks: number
}

/**
 * The action buttons for a lead's status. When the lead has used up its
 * follow-ups or unseen checks, "Close as no reply" is the main button and the
 * lifecycle steps stay available as outline buttons.
 */
export function LeadActionButtons({
  lead,
  maxFollowUps,
  busy,
  onAction,
  onCloseAsNoReply,
  onClose,
  secondary = false,
}: {
  lead: ButtonLead
  maxFollowUps: number
  busy: boolean
  onAction: (action: LeadActionInput) => void
  onCloseAsNoReply: () => void
  onClose: () => void
  /** The page has a more obvious next step, so no step button is primary. */
  secondary?: boolean
}) {
  const offerClose = shouldOfferClose(lead, {
    leadMaxFollowUps: maxFollowUps,
  })
  const steps = STEP_ACTIONS[lead.status]
  return (
    <div className="flex flex-wrap gap-2">
      {offerClose && (
        <Button
          className="max-sm:min-h-11"
          disabled={busy}
          onClick={onCloseAsNoReply}
        >
          Close as no reply
        </Button>
      )}
      {steps.map((step, index) => (
        <Button
          key={step.type}
          className="max-sm:min-h-11"
          variant={
            index === 0 && !offerClose && !secondary ? 'default' : 'outline'
          }
          disabled={busy}
          onClick={() => onAction({ type: step.type, id: lead.id })}
        >
          {step.label}
        </Button>
      ))}
      {isOpenLead(lead.status) && (
        <Button
          variant="outline"
          className="max-sm:min-h-11"
          disabled={busy}
          onClick={onClose}
        >
          Close lead
        </Button>
      )}
    </div>
  )
}
