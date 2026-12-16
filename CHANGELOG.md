# Changelog

All notable changes are listed here, newest first. Versions follow semver.

## 1.12.0 - 2026-12-16

Commits after `1.11.0` to the release commit.

### Added

- Two charts on the dashboard: "Invoiced by month" and "Invoices by status". The leads stats panel has a chart of saved, messaged, replied, won and closed leads per platform.
- The public calculator page at `/` is cached for 5 minutes. A deploy or any catalogue or settings change starts a new copy. The `X-Page-Cache` header shows `hit` or `miss`.
- `bun run bench` runs performance benchmarks for email building and MCP calls.
- `bun run size` builds the Worker and fails if it is over 1.5 MiB gzipped.

### Changed

- The daily job now only finds work and queues it on Cloudflare Queues. Each invoice or quote reminder, recurring invoice, lead digest email, lead push and quote request email runs in its own invocation. A failed message is retried after 30, 60 and 120 seconds, then moves to `quoteflare-jobs-dlq`. A message delivered twice still sends one email or creates one invoice.
- Higher daily caps, since the cron no longer does the work itself: 25 recurring invoices, 100 invoice reminders, 50 quote reminders and 20 push devices. The push device maximum rose from 90 to 500. The caps no longer depend on the Workers plan.
- The Worker is 41% smaller (1885 KiB to 1115 KiB gzipped) and starts in about a third of the time. Emails use inline styles instead of Tailwind and load only when an email is sent, and the browser downloads 4 font files instead of 12.
- The dashboard, services and settings pages read fewer columns and rows from D1.
- The MCP `get_defaults` and `import_catalog` tools use the stored exchange rates and no longer fetch fresh ones. The daily job keeps them up to date.
- `robots.txt` now disallows the whole site, including the calculator page.
- Invocation logs are on, and `compatibility_date` is `2026-12-08`.
- New IDs come from nanoid. They keep the 24-character format: a lowercase letter, then 23 lowercase letters and digits.
- Dependencies upgraded, including Wrangler 4.173 and Miniflare 5.

### Upgrading

- Create the two queues before you deploy: `bunx wrangler queues create quoteflare-jobs` and `bunx wrangler queues create quoteflare-jobs-dlq`. Copy the `[[queues.producers]]` and `[[queues.consumers]]` blocks from `wrangler.toml` into `wrangler.production.toml`.
- Apply migration `0034` with `bun run db:migrate:remote`. It adds `catalogue_version` to `settings` with a default of 0. Export the database first with `bun run db:export`.
- If you set the `DAILY_*_LIMIT` vars for the free plan, you can remove them. The new defaults fit it.

## 1.11.0 - 2026-12-12

Commits after `1.10.0` to the release commit.

### Added

- A time zone setting under Settings, General. The admin, emails, the lead summary, the daily job and MCP tools count "today" in that zone. Timestamps in MCP results stay in UTC.
- Phone numbers on clients and on quote contacts. `get_client` and `get_quote` return them, and the client tools accept `phone`.
- Recurring schedules can end on a date, after a number of runs, or never. The first limit reached ends the schedule, and an ended schedule shows "Ended". The MCP recurring tools take `endDate` and `maxRuns` and return `runCount`.
- A fixed "Valid until" date on quotes. Sending and resending keep it, and a date that has passed stops the send.
- A review step in the public quote calculator, with an estimate view.
- Public quote and invoice header bars that show where the document stands: due date and days left, overdue days, paid date, or the total with "Accept" and "Decline". On a phone they stick to the bottom of the screen.
- Quote number and source columns on the quotes list, and search and filters on the packages page.
- Tabs on the leads page, tooltips for service details in the admin table, and an unsaved changes guard on the settings form.

### Changed

- The invoice table and the invoice email editor have a new layout.
- Page titles and empty states are clearer across the admin and the calculator.
- Dates and the multi-currency overview use the new formatting, and the packages page groups its content in an accordion.
- The quote scope step uses a button group in place of a toggle group.

### Fixed

- The actions column header on tables is hidden from screen readers.
- The "Log out" button is disabled in dev mode.

### Upgrading

- Apply migrations `0032` and `0033` with `bun run db:migrate:remote` before you deploy. They add columns to `clients`, `quotes`, `recurring_schedules` and `settings`, and every column has a default. Export the database first with `bun run db:export`.
- The time zone defaults to `Asia/Colombo`. Change it under Settings, General if you work elsewhere.

## 1.10.0 - 2026-12-10

Commits `0c4f7b1` to the release commit.

### Added

- Invoices use the quote's document layout. The admin page, the public page at `/i/$token` and the PDF share it, and each line can have details.
- The invoice editor shows a live preview, adds lines from your services, and asks before you leave with unsaved changes.
- "Mark as paid" records the payment date, method and an optional reference. The admin invoice page shows them in a Payment card.
- "Duplicate" on invoices and quotes.
- Views of client links. Quoteflare counts when a client opens an invoice or quote, and sends a push on the first view if push is set up. The invoice and quote lists have an optional "Last viewed" column.
- A Timeline card on invoices and an Activity card on quotes, with events, emails and their delivery status.
- Totals per currency on the client page: billed, paid, outstanding and average days to pay.
- MCP: invoice lines take details, marking paid takes `paidOn`, `paymentMethod` and `paymentReference`, `get_invoice` and `get_quote` return views and a timeline, and `get_client` returns totals.

### Changed

- The sidebar is regrouped into Sales, Billing and Catalog, with Settings and "View public site" at the bottom.
- "Add from a service" on invoices lists one-time services only.
- The MCP `get_quote` result has `timeline` in place of `history`.
- The reply-to email moved from the General settings to the "Invoice email" card on the Invoicing tab. The saved address is kept.

### Removed

- Opener and follow-up message templates for leads. "Chat" opens the conversation without copying or prefilling a message. The database columns stay.

### Fixed

- List pages ignore filter values in the URL that match no option, such as `?status=all` from an old bookmark.

### Upgrading

- Apply migration `0031` with `bun run db:migrate:remote` before you deploy. It adds columns to `invoices`, `quotes` and `invoice_items`, creates `invoice_events`, and rebuilds `quote_events` with its rows copied over. Export the database first with `bun run db:export`.
- Invoices already marked paid show "Paid" without a date.
- A browser that has opened `/admin` is not counted as a view. Your other devices are.

## 1.9.0 - 2026-12-10

Commits `06ff862` to the release commit.

### Added

- Quotes are laid out as documents. The admin page, the public page at `/q/$token` and the PDF share the layout, and the quote editor shows a live preview.
- Quotes have a company, project title and subtitle, intro and terms. Items have a details line and can be marked optional. Optional items show a price but count toward no total and are left off the invoice.
- "Show on quote" switches that turn parts of one quote on or off. The server leaves hidden parts out of what the public page receives.
- Phone, signer name and default quote terms in settings.
- A Print button on the admin quote page.
- The MCP `get_quote` and `update_quote` tools cover the new text fields.
- `DAILY_RECURRING_LIMIT`, `DAILY_INVOICE_REMINDER_LIMIT`, `DAILY_QUOTE_REMINDER_LIMIT` and `DAILY_PUSH_DEVICE_LIMIT` set the per-run caps of the daily job.

### Changed

- The daily job's default caps are lower so that a run fits the Workers Free plan: 2 recurring invoices (was 5), 20 invoice reminders (was 40), 10 quote reminders (was 20) and 5 push devices.
- Quotes from the calculator now keep each service's description and show it as the item's details.
- Changing a text field the client sees on a sent or expired quote through MCP now needs approval.

### Fixed

- The daily job runs every step even when an earlier one fails, and due schedules of archived clients no longer fill a run.
- Accepting or declining is refused if the quote changed after the client loaded it.
- A declined quote can no longer be turned into an invoice through MCP.
- Dismissing 100 quotes at once stays within D1's limit of 100 bound values.
- The `DAILY_*` examples in `wrangler.toml` are commented out. As uncommented lines they landed in `[observability.issues]` and Wrangler warned about unknown fields.

### Upgrading

- Apply migration `0030` with `bun run db:migrate:remote` before you deploy. It adds columns to `quotes` and `settings`.
- If you have more than a few due items a day and are on a paid plan, raise the `DAILY_*` vars. See "Daily job limits" in `docs/guide.md`.

## 1.8.0 - 2026-12-06

Commits `b8419e7` to `ab0e301`.

### Added

- API keys, created on the Integrations tab of `/admin/settings`. Each key sets none, read or write on clients, invoices, quotes, recurring, leads and catalogue. The key is shown once, and the database stores only its hash and prefix (`api_keys`).
- An MCP server at `/api/mcp` that takes an API key as a bearer token. It has 24 read tools across every area, including `whoami` and `get_defaults`. A key lists only the tools its levels allow.
- 32 MCP tools that write: clients, invoice drafts and status, quotes, recurring schedules, leads, and the catalogue, including `import_catalog`. No tool sends email. Each change adds a row to `mcp_writes`, and the Integrations tab shows the last 20.
- Approvals for MCP changes that could email a client or change how you are paid, such as moving an invoice to `sent`, turning on auto send, changing a client's email, or `set_advance_paid`. The tool stores a request in `mcp_approvals` and returns `pending_approval`. You approve or reject requests at `/admin/approvals`, and the sidebar shows how many are pending. Approval fails if the records changed since the request, and requests expire after 24 hours.
- `/mcp` for OAuth clients such as ChatGPT, through Cloudflare Access Managed OAuth. It needs a separate Access application and the optional `ACCESS_MCP_AUD` secret. Without that secret `/mcp` returns 404.
- A per-IP limit of 60 requests a minute on both MCP paths (`API_LIMITER`).
- A maskable PWA icon and `bun run pwa:assets`, which regenerates the icons.

### Changed

- The PWA icons were redrawn, and the theme and background colors are now dark (`#0a0a0a`).

### Upgrading

- Apply migrations `0027` to `0029` with `bun run db:migrate:remote` before you deploy. They only add tables.
- Add the `API_LIMITER` rate limit block from `wrangler.toml` to `wrangler.production.toml` if it is not there.
- To use `/mcp`, follow "Connecting with OAuth" in `docs/guide.md`. `/api/mcp` needs no extra setup beyond `APP_ORIGIN`.

## 1.7.0 - 2026-11-15

Commits `193210c` to `594aa24`.

### Added

- Lead tracking at `/admin/leads`. Save a social profile (Instagram, Facebook, TikTok, LinkedIn, X, WhatsApp or other) as a lead and move it through `saved`, `messaged`, `seen`, `replied`, `won` and `closed`. Each lead has a next action date, a follow-up count, a close reason and an event history. Duplicate profiles are rejected.
- The leads page opens on a Today section that lists the leads due for action, and an Add lead dialog.
- The web manifest declares a share target, so you can share a profile from your phone to `/admin/leads/new` to save it as a lead.
- Opener and follow-up message templates, edited in settings, and a limit on follow-ups per lead (`lead_max_follow_ups`, default 2).
- A daily lead digest email, which you can turn off in settings (`send_lead_digest`). The admin overview also shows lead counts.
- A lead can be converted to a client or to a new quote, and the lead keeps a link to both.
- A statistics panel on the leads page.
- Web push notifications for the daily lead summary. Subscriptions are stored in `push_subscriptions`, and `scripts/generate-vapid-keys.ts` creates the VAPID keys. The setup steps are in `docs/guide.md`.
- The admin settings page is split into tabs.

### Changed

- The web manifest configuration was updated.
- The bun version is pinned to 1.4.4 and `packageManager` is set in `package.json`.

## 1.6.0 - 2026-10-31

Commits `eee6273` to `e1c2c92`.

### Added

- Services can be marked always included, so the calculator adds them to every quote.
- Quotes have numbers, and quote emails are sent for new quotes.
- Clients can open a public quote page at `/q/$token`. Quotes follow a lifecycle (`quotes.status`) that the daily job also updates, and the page has a confirmation dialog for accepting a quote.
- Admins can edit a quote after it is created.
- Quote requests have spam protection. The admin quote list can export CSV and dismiss quotes in bulk.
- Confirmation dialogs on key actions in the admin quote and invoice pages.
- Quotes can be saved and managed locally in the calculator.
- The quote review page has a PDF download option.
- The admin quote and invoice lists show the converted amount under the base total when a display currency is set. The quote and invoice detail pages also show the rate. The quote CSV export has `Display currency` and `Display rate` columns at the end.
- Invoices can show amounts in an approved currency (`invoices.display_currency`, `invoices.display_rate`). The invoice editor has a "Show amounts in" picker that fills in the current rate, which you can edit. Invoices made from a quote inherit the quote's currency and rate. The public invoice page, invoice emails and reminders show the converted amount with the base amount beside it. Totals and stored amounts stay in the base currency.
- Exchange rates are stored in `exchange_rates` and refreshed by the daily job and when settings are saved. If Frankfurter is down, the stored rates are used.
- A quote keeps the currency and rate the client chose in the calculator (`quotes.display_currency`, `quotes.display_rate`). The public quote page and the quote emails show amounts in that currency, with the base total beside it.
- Admins can create quotes at `/admin/quotes/new`, with an optional client picker, items, discount and an internal note. The quote starts as `new` and is sent from its detail page.
- `quotes.source` records whether a quote came from the calculator or the admin, and the activity log shows `Created by you` for admin quotes.

### Changed

- The dashboard's new quote requests leave out quotes the admin created.

## 1.5.0 - 2026-10-30

Commits `bb1b3bd` to `cca2f54`.

### Added

- Notes field on invoices.
- Payment link field on invoices.
- Private flag on services and packages.
- Approved currencies and exchange rates.
- Multi-select component and its registry dependencies.

### Changed

- The admin settings form marks required fields.

## 1.4.0 - 2026-10-29

Commits `329bf7a` to `df80fde`.

### Added

- R2 bucket binding for logo uploads. R2 is optional in the docs.
- Customizable calculator title and description in settings.

### Changed

- Invoices read payment terms from settings.
- SVG logo uploads are sanitized, and server error handling is stricter.
- `keep_vars` moved into the wrangler config.
- Class names use the `cn` utility.

## 1.3.0 - 2026-10-28

Commits `ec52b63` to `233bb6d`.

### Added

- Charts on the admin overview, built with recharts.
- Site icons, logos, and a web manifest.
- Security policy and HTTP security headers.
- Rate limiting and further security hardening.
- Categories for packages, and a category filter in the calculator steps.
- Recurring schedule creation from quotes.
- Cloudflare Access logout button in the admin.
- Branding and a deploy-to-Cloudflare button.
- Project guide and updated setup docs.

### Changed

- Personal configuration moved out of the repo, leaving generic config files (PR #1).
- `db:seed` only seeds the service catalogue.
- Email templates share one layout component.
- Route components are inlined for colocation, and the admin layout and sidebar are simpler.
- Unused dependencies and internal exports were removed.
- Dev tools are hidden in the admin sidebar in development mode.

### Fixed

- The deploy script no longer passes a redundant wrangler config flag.

## 1.2.0 - 2026-10-27

Commits `1394b4b` to `027972b`.

### Added

- Automated invoice reminder emails and a daily job that marks overdue invoices.
- Recurring invoices and schedules.
- Package management and a package selection step in the calculator.
- Single quantity mode for services.
- Public API and Resend webhook endpoints.
- Bank details in settings and on invoices.
- Advance payments on invoices.
- Admin dashboard overview page.
- Toast notifications with sonner.
- Review quote button in the calculator summary.
- Confirmation dialog for destructive actions.
- Dynamic branding in the site header.

### Changed

- Error handling, validation, and request limits are stricter.
- Server actions share a helper for error handling.
- The custom price override and options steps were removed from the calculator.
- The custom container component was replaced with the Tailwind container utility.

### Fixed

- Invoice form state resets after saving an existing invoice.

## 1.1.0 - 2026-10-27

Commits `f2d21e0` to `bb6c5b5`.

### Added

- Quote requests and quote management.
- Client management in the admin panel.
- Admin invoice list and creation UI.
- Public invoice links and status transitions.
- Quote to invoice conversion.
- Invoice emails sent through the Resend API.
- Customizable invoice email templates.
- Back buttons and dynamic breadcrumbs on admin pages.
- Print styles.
- Turnstile site key in the wrangler config.

### Changed

- Admin lists use the data table component.
- Action buttons use ButtonGroup.
- The application was renamed from QuoteKit to Quoteflare.
- Form layouts have more spacing, and the codebase was reformatted.

### Removed

- The unused `cn` package.

## 1.0.0 - 2026-10-27

Commits `1b9fc61` to `f09f046`.

### Added

- TanStack Start project on Cloudflare Workers.
- Drizzle ORM schema and database migrations.
- Cloudflare Access authentication for admin routes.
- Business settings and logo upload.
- Admin dashboard layout and navigation.
- Services and categories management.
- Pricing calculation and validation module.
- Price calculator with its routes and seed data.
- Remote service import script.
- Data table component.

### Changed

- Currency set to LKR.
- Header, step navigation, theme toggle, and fonts were updated.
