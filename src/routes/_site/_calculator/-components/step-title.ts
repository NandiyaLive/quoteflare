import { pageTitle } from '#/lib/page-title'

type Match = { routeId: string; loaderData?: unknown }

const loaded = <T>(matches: Match[], routeId: string) =>
  matches.find((m) => m.routeId === routeId)?.loaderData as T | undefined

/**
 * A calculator step's title, followed by the business name when it is set.
 * Without a `step` it is the calculator's own title from settings.
 */
export const stepTitle = (matches: Match[], step?: string) =>
  pageTitle(
    step ??
      loaded<{ pageTitle: string }>(matches, '/_site/_calculator')?.pageTitle ??
      'Packages',
    loaded<{ name: string }>(matches, '/_site')?.name ?? '',
  )
