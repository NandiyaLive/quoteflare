/** A document title, such as "Invoices · Quoteflare". */
export const pageTitle = (page: string, site = 'Quoteflare') =>
  site ? `${page} · ${site}` : page

/** The `head` meta of an admin page. */
export const adminHead = (page: string) => ({
  meta: [{ title: pageTitle(page) }],
})
