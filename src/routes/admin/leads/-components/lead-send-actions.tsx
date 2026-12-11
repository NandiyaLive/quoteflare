import { CheckIcon, ExternalLinkIcon, MoreHorizontalIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { LeadStatus } from '#/db/schema'
import { STEP_ACTIONS, type LeadActionInput } from '#/lib/lead-inputs'
import {
  canCloseAsNoReply,
  isOpenLead,
  messageLink,
  shouldOfferClose,
} from '#/lib/leads'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type SendLead = {
  id: string
  handle: string
  name: string
  platform: Parameters<typeof messageLink>[0]['platform']
  profileUrl: string
  status: LeadStatus
  followUps: number
  unseenChecks: number
}

type Phase = 'idle' | 'opened' | 'returned'

const lowerFirst = (value: string) =>
  value.charAt(0).toLowerCase() + value.slice(1)

/**
 * A Today card's actions: open the chat, the column's first step, and the rest
 * in the "..." menu. With `askOnReturn`, coming back to this tab asks whether
 * the message was sent. Nothing changes the lead's status until the user says.
 */
export function LeadSendActions({
  lead,
  children,
  maxFollowUps,
  busy,
  onAction,
  onCloseAsNoReply,
  onClose,
  askOnReturn,
}: {
  lead: SendLead
  children: ReactNode
  maxFollowUps: number
  busy: boolean
  onAction: (action: LeadActionInput) => void
  onCloseAsNoReply: () => void
  onClose: () => void
  askOnReturn: boolean
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [nextStep, ...otherSteps] = STEP_ACTIONS[lead.status]
  const offerClose = shouldOfferClose(lead, { leadMaxFollowUps: maxFollowUps })

  useEffect(() => {
    if (phase !== 'opened') return
    const back = () => {
      if (document.visibilityState === 'visible') setPhase('returned')
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [phase])

  const openChat = () => {
    window.open(messageLink(lead), '_blank', 'noopener,noreferrer')
    if (askOnReturn) setPhase('opened')
  }

  const returned = phase === 'returned' && nextStep

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">{children}</div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="icon"
                className="max-sm:size-11"
                aria-label={`More actions for ${lead.handle}`}
                disabled={busy}
              />
            }
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {otherSteps.map((step) => (
              <DropdownMenuItem
                key={step.type}
                onClick={() => onAction({ type: step.type, id: lead.id })}
              >
                {step.label}
              </DropdownMenuItem>
            ))}
            {offerClose || !canCloseAsNoReply(lead.status) ? null : (
              <DropdownMenuItem onClick={onCloseAsNoReply}>
                Close as no reply
              </DropdownMenuItem>
            )}
            {isOpenLead(lead.status) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onClose}>
                  Drop lead
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {returned ? (
          <>
            <Button
              className="max-sm:min-h-11"
              disabled={busy}
              onClick={() => onAction({ type: nextStep.type, id: lead.id })}
            >
              <CheckIcon />
              Yes, {lowerFirst(nextStep.label)}
            </Button>
            <Button
              variant="outline"
              className="max-sm:min-h-11"
              onClick={() => setPhase('idle')}
            >
              Not yet
            </Button>
          </>
        ) : (
          <>
            {offerClose && (
              <Button
                className="max-sm:min-h-11"
                disabled={busy}
                onClick={onCloseAsNoReply}
              >
                Close as no reply
              </Button>
            )}
            {nextStep && (
              <Button
                variant={offerClose ? 'outline' : 'default'}
                className="max-sm:min-h-11"
                disabled={busy}
                onClick={() => onAction({ type: nextStep.type, id: lead.id })}
              >
                {nextStep.label}
              </Button>
            )}
            <Button
              variant="outline"
              className="max-sm:min-h-11"
              onClick={openChat}
            >
              <ExternalLinkIcon />
              Chat
            </Button>
          </>
        )}
      </div>
      {returned && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          Did you send the message to {lead.handle}?
        </p>
      )}
    </div>
  )
}
