import type { z } from 'zod'
import { recordMcpWrite } from '#/server/mcp-writes'
import { ToolError } from './results'
import { defineTool, type Tool, type ToolContext } from './tool'

type Written = {
  /** The record that changed, or null when nothing did. */
  target: string | null
  result: Record<string, unknown>
}

/**
 * A tool that writes. It records each change in `mcp_writes`, so a handler
 * only has to name what it changed. A handler that fails throws a `ToolError`
 * and nothing is recorded.
 */
export function defineWriteTool<Schema extends z.ZodObject>({
  run,
  ...tool
}: Omit<Tool, 'inputSchema' | 'run'> & {
  inputSchema: Schema
  run: (context: ToolContext, input: z.output<Schema>) => Promise<Written>
}): Tool {
  return defineTool({
    ...tool,
    run: async (context, input) => {
      const { target, result } = await run(context, input)
      if (target !== null) {
        await recordMcpWrite(
          context.db,
          {
            tool: tool.name,
            callerKind: 'key',
            callerId: context.caller.id,
            targetId: target,
          },
          context.now(),
        )
      }
      return result
    },
  })
}

/** Parses a tool's input with the form schema the admin uses. */
export function parseInput<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new ToolError(
    parsed.error.issues
      .map((issue) =>
        issue.path.length > 0
          ? `${issue.path.join('.')}: ${issue.message}`
          : issue.message,
      )
      .join('; '),
  )
}

/** The value of a successful domain result, or its errors for the model. */
export function unwrap<Result extends { ok: boolean }>(result: Result) {
  if (result.ok) return result as Extract<Result, { ok: true }>
  const failure = result as unknown as {
    error?: string
    errors?: Record<string, string>
  }
  throw new ToolError(
    failure.error ??
      Object.entries(failure.errors ?? {})
        .map(([field, message]) =>
          field === 'form' ? message : `${field}: ${message}`,
        )
        .join('; '),
  )
}

/** Until approvals exist, a write that needs one is refused. */
export function refuseIfNeedsApproval(reason: string | null, adminUrl: string) {
  if (reason === null) return
  throw new ToolError(
    `This change needs the owner's approval because ${reason}. Nothing was changed. The owner can make it in the admin: ${adminUrl}`,
  )
}
