# Quoteflare guide

A single-user invoicing platform on Cloudflare's free tier. It has a public pricing calculator, a private dashboard for services, clients and invoices, email through Resend, and scheduled jobs. It has no payment gateways.

## Requirements

- Node.js 22.12 or newer (Vitest, Wrangler and TanStack Start require it)
- [Bun](https://bun.sh)
- A Cloudflare account with the domain added to Cloudflare DNS
- A Resend account
- Wrangler, signed in with `bunx wrangler login`

Check the setup with:

```bash
node -v
bunx wrangler whoami
```

## Development

```bash
bun install
bun run dev
```

The dev server runs on http://localhost:3000. Run it with `bun run dev`, not `bun --bun run dev`, which breaks the Cloudflare plugin. Trigger the scheduled handler locally with:

```bash
curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=*+*+*+*+*"
```

The cron only queues the day's emails, pushes and recurring runs. Miniflare runs the queue consumer in the same dev server, so after the `curl` each queued message is handled a moment later, and the Worker log shows `queue: <type> done` lines. A consumer that throws is retried up to three times, then dropped, because the local queue has no dead letter queue to read.

Other scripts: `bun run build`, `bun run deploy`, and `bun run cf-typegen` to regenerate `worker-configuration.d.ts` after editing `wrangler.toml`.

Checks: `bun run test` (Vitest), `bun run lint` (ESLint), `bun run typecheck` (tsc) and `bun run format` (Prettier).

## Project layout

Routes are directory based. A page's `index.tsx` holds the route options and the page component itself. Components that two or more routes share, or that a page composes, live in the route folder's `-components` folder, for example `src/routes/_site/_calculator/-components/summary.tsx`. The two invoice editors and the recurring editor are shared by their `new` and `$id` routes, so those pages render them with a short inline component. TanStack Router ignores files and folders whose names start with `-`, so they never become routes. Components shared across routes go in `src/components/common`.

Other folders: `src/db` (Drizzle schema), `src/lib` (shared helpers), `src/server` (server-only code), `src/jobs` (scheduled jobs).

## Database

D1 (binding `DB`, database `quoteflare`) is accessed through Drizzle. The schema lives in `src/db/schema.ts`. Money is stored in cents, tax rates and percentage price modifiers in basis points (1500 = 15%), and dates as ISO 8601 text.

```bash
bun run db:generate        # write a new migration to drizzle/ after editing the schema
bun run db:migrate:local   # apply migrations to the local database
bun run db:migrate:remote  # apply migrations to the remote database
bun run db:seed            # insert the sample service catalogue locally (safe to run twice)
```

`db:seed` imports the service catalogue in `src/db/seed-services.json` (categories, services, options, dependencies, package categories and packages) with the same importer as `bun run services:import`. It does not create settings, clients or invoices. Prices are in USD. A second run creates nothing.

## UI components

The UI uses shadcn/ui on Base UI (`components.json`, style `base-nova`). Add components with `bunx --bun shadcn@latest add <name>`; they land in `src/components/ui`. Custom components are written only when shadcn has no equivalent.

## Admin access

Everything under `/admin` sits behind Cloudflare Access (one-time PIN, one allowed email). The Worker also verifies the Access JWT on its own, so a request that skips Access still gets a 401. It reads the JWT from the `Cf-Access-Jwt-Assertion` header, or from the `CF_Authorization` cookie when the header is missing. Server function calls go to `/_serverFn/*`, which Access does not cover, so they carry the JWT only in the cookie. A request-level middleware (`src/start.ts`) guards every `/admin` path, and `requireAdmin` in `src/server/admin-middleware.ts` guards admin server functions. Declare admin server functions with `createServerFn().middleware([requireAdmin])` directly in the file that uses them, because the compiler only extracts handlers from literal `createServerFn` calls.

Configuration:

- `ACCESS_TEAM_DOMAIN` is a plain var in your wrangler config.
- `ACCESS_AUD` is the Access application's audience tag. Set it with `bunx wrangler secret put ACCESS_AUD`.
- `ACCESS_MCP_AUD` is optional. It is the audience tag of the separate `/mcp` application for OAuth clients (see Connecting with OAuth).
- `ACCESS_DEV_EMAIL` is for local development only. Copy `.dev.vars.example` to `.dev.vars` and `/admin` accepts that identity, but only when the request host is `localhost`, `127.0.0.1` or `[::1]`. Never set it in production.

The Access application covers `<your domain>/admin/*` with a single Allow policy for your email and the One-time PIN login method. The Worker is attached to that hostname through `routes` in your wrangler config.

## Production setup

The scripts `deploy:production`, `db:migrate:remote` and `db:export` read `wrangler.production.toml`. Git ignores that file, so your domain, vars and database ID stay out of the repository. Start by copying `wrangler.toml`. The comments at the top of that file list what to change.

One-time setup, in order:

1. Create the D1 database and the two queues, then copy `wrangler.toml` to `wrangler.production.toml` and put the database ID in it. R2 is optional (see Files and business settings).

   ```bash
   bunx wrangler queues create quoteflare-jobs
   bunx wrangler queues create quoteflare-jobs-dlq
   ```

2. Apply migrations: `bun run db:migrate:remote`.
3. Set the secrets. Each command prompts for the value:

   ```bash
   bunx wrangler secret put ACCESS_AUD
   bunx wrangler secret put TURNSTILE_SECRET
   bunx wrangler secret put RESEND_API_KEY
   bunx wrangler secret put RESEND_WEBHOOK_SECRET
   bunx wrangler secret list
   ```

   `secret list` must show all four names exactly. A misspelled name is silently ignored by the Worker. `ACCESS_MCP_AUD` is a fifth, optional secret for OAuth clients on `/mcp` (see Connecting with OAuth).

4. Add a `[vars]` block to `wrangler.production.toml` with `ACCESS_TEAM_DOMAIN`, `TURNSTILE_SITE_KEY`, `EMAIL_FROM`, `APP_ORIGIN` and `ALLOWED_ORIGINS`.
5. Create the Access application for `/admin/*` with one Allow policy for your email, register the Resend webhook, and verify the sending domain in Resend (see the sections above).
6. Deploy with `bun run deploy:production`, or push to the branch connected to Workers Builds.
7. Watch the Worker with `bunx wrangler tail`.

Production starts with no sample data. Never run `db:seed` against the remote database. To start from a clean state, delete the rows in `invoice_items`, `invoices`, `quotes`, `email_log`, `recurring_schedules` and `clients`, then set `settings.next_invoice_number` to 1. Take a backup first (see Backups).

## Files and business settings

Business details are edited at `/admin/settings`. The logo is the only thing stored in R2, and R2 is optional. Cloudflare asks for a payment method before you can create a bucket, so the `[[r2_buckets]]` block in `wrangler.toml` is commented out. Without it the app runs normally, the logo card is hidden on the settings page, and invoices show no logo. The open settings tab is kept in the URL, such as `?tab=invoicing`, and switching tabs or leaving the page with unsaved changes asks first.

To turn logos on, create the bucket, then uncomment the block in your wrangler config and redeploy:

```bash
bunx wrangler r2 bucket create quoteflare
```

The logo is stored under `logo/<random>.<ext>` in the bucket bound as `FILES`, limited to PNG, JPG or SVG and 1 MB. `/files/logo` streams the current logo and is public so invoices can show it. Choosing a file on the General tab shows it and uploads it at once.

## Services

Services are managed at `/admin/services`. Prices are entered as decimals (`49.99`) and stored in cents. Percentage option values are stored in basis points. Services and options are never deleted. Archiving a service sets `active` to false, and removing an option in the editor archives it, so older quotes and invoices keep their references. Removing an option group deletes the group, and its options stay on the service as independent add-ons. The list shows active services by default, and the filter also offers archived and all. The order set with the arrow buttons is stored in `sort_order`.

A service has these settings:

- A category. Categories are managed from the Categories button and can only be removed when empty.
- A pricing mode. `fixed` services use the unit price. `custom` services treat it as a default and take the real price per quote.
- Billing: one time, weekly, monthly, quarterly or yearly.
- Quantity rules (minimum, maximum, step), a taxable flag, estimated days and a short note.
- Option groups. An option can sit in a group where the client chooses one or any, and a group can be required. Options outside a group are independent add-ons.
- Required services. A service can depend on others. Self references and loops are rejected.
- Always included. The calculator selects the service for every quote, including quotes started from a package, and the customer cannot remove it. They can still change its quantity and options. The server adds the service (and anything it requires) at its minimum quantity when a quote arrives without it, so a stale page or a direct request cannot skip it. A private service or a `custom` priced service cannot be always included. Archiving the service stops it being added.

### Importing services

Load services from a JSON file into the local database with:

```bash
bun run services:import scripts/services.example.json --dry-run   # validate only
bun run services:import scripts/services.example.json
```

The file format is shown in `scripts/services.example.json`. Categories, option groups and required services are referenced by name. An optional `packages` list names the services, quantities and options each package preselects, and the `packageCategories` entry it belongs to. A service or package whose name already exists is skipped, so the command is safe to run twice. The script uses the same validation and save code as the admin page. By default it writes to the local database. To import into the deployed database, run `bun run services:import:remote <file>`, which passes `--remote` and uses `wrangler.production.toml`. The D1 binding in that file needs `remote = true`. Run it with `--dry-run` first, and take a backup before a real import. You can also create services in production through `/admin/services`.

`db:seed` loads the generic catalogue in `src/db/seed-services.json`. Keep your own catalogue in `local/services.json`, which git ignores, and import it with `bun run services:import local/services.json`.

## Quotes

A quote is laid out as a document, and the editor shows a preview of it as you type. The admin page, the public page at `/q/<token>` and the PDF all use the same layout. "Print" on the admin page and "Download PDF" on the public page open the browser's print dialog.

Each quote can hold a company, a project title and subtitle, an intro paragraph and terms (one per line). An item can have a details line and can be marked optional. Optional items are listed under "Optional extras" with their prices, and no total counts them unless the client chooses them.

While a quote is sent, the public page puts a checkbox beside each optional extra. As the client ticks them, the totals, the bar and the accept dialog include them. Nothing is saved until the client accepts. The ticked extras then move into the quote's items, or its recurring charges for a recurring extra, with an "Optional extra" tag, and the quote's total is updated. From then on the invoice, a recurring schedule made from the quote and MCP `get_quote` treat them like any other item. A decline carries no extras, and the choice cannot be changed after accepting.

After acceptance the public page stops showing the extras the client left out. The admin page still lists them, with a note that they were not chosen. The accepted entry in the quote's activity names the chosen extras and the old and new totals. The email you get lists the chosen extras with the new total. Duplicating an accepted quote offers every extra again. A PDF printed before accepting shows the ticks and says they count only once the quote is accepted online.

"Show on quote" turns parts of the layout on or off for one quote: the logo, business email, phone and address, client company and email, project, date, validity date, intro, item details, tax line, optional extras, terms and signature block. The public page does not receive a hidden part at all. Business address and client email start off.

The phone number, signer name and default terms are set in `/admin/settings`. A new quote copies the default terms.

"Valid until" in the editor sets the quote's last day. Sending and resending keep that date, and a date that has passed stops the send. Left empty, the date is counted from the day the quote is sent, using the validity days in settings.

The quote page has one primary button for the status: "Send quote" for a new quote, "Create invoice" for a sent or accepted one, "Resend quote" for an expired one. "Edit" stays beside it, and the "More" menu holds the rest.

A client's answer applies to the version of the quote they saw. If you change the quote while their page is open, accepting or declining is refused and the page reloads the new version. A declined or dismissed quote cannot be turned into an invoice.

## Invoice layout

Invoices use the quote's layout and styles (`InvoiceDocument` in `src/components/invoice`). The admin invoice page, the public page at `/i/<token>` and the PDF draw the same document. "Print" on the admin page and "Download PDF" on the public page open the browser's print dialog with the invoice number as the PDF name.

## Public pages

The bar above a public invoice says where the invoice stands: the due date and the days left, "Due today", the days overdue, "Paid on" with the date, or "Void". It counts days in the business time zone. An unpaid invoice also shows the amount due and, when it has a payment link, "Pay online". While a quote is sent, its bar shows the total with "Accept" and "Decline". On a phone both of those bars stick to the bottom of the screen. A converted quote shows "View invoice" once its invoice is sent, and drops it if the invoice is void. Neither bar prints.

An invoice has no show and hide switches. A part with no value is left out: tax when the rate is 0, the discount when there is none, and how to pay when there is no payment link, instructions or bank details. A paid invoice shows "Paid on" and the paid date, or "Paid" when the date was not recorded, and drops the payment link. A void invoice shows "Void" and drops how to pay. An invoice with an advance shows the advance and the amount still due.

## Writing and paying invoices

A draft opens in an editor with the form on the left and the invoice on the right. Below the `lg` breakpoint the two become Edit and Preview tabs. The preview redraws on every change. Lines whose quantity or price does not parse yet are left out of it, and a message above it gives the first problem that would stop a save. "Add from a service" adds a line from an active one-time service: its name, its description as the details, its price, its minimum quantity and its taxable flag. The invoice keeps its own copy, so a later change to the service does not reach it. Leaving the page with unsaved changes asks first, and the status buttons stay disabled until the draft is saved. The client picker has a "New client" item, and buttons under the due date set it to the issue date or 7, 14 or 30 days after.

A saved draft has "Send to client" as its primary button, and a sent or overdue invoice has "Mark as paid" with "Resend" beside it. "Print", "Duplicate" and "Void" are in the "More" menu. The daily job marks invoices overdue, so the page has no button for it.

"Mark as paid" asks for the date the money arrived (today by default), the method and an optional reference. The date cannot be before the issue date or after today. The admin invoice page shows all three in a Payment card. "Undo paid" moves the invoice back to sent and clears them.

"Duplicate" on an invoice makes a new draft with the next number. It keeps the client, lines, discount, tax rate, currency, notes, payment link and advance percentage. It is issued today and is due after the payment terms in settings. The display currency is not copied. "Duplicate" on a quote makes a new unsent quote with every field, switch and item of the original. Each copy's "created" history entry names the invoice or quote it came from.

## Views, timeline and client totals

After `/i/<token>` or `/q/<token>` loads, the page sends `POST /api/views` with `{ kind, token }` through `navigator.sendBeacon`. The endpoint counts the view on a non-draft invoice, or on a quote the link can show (sent, accepted, declined, expired or converted). It sets the first and last view times, adds 1 to the count, and always answers 204. The first view writes a "Viewed by the client" entry. A later view writes one only when the previous view is more than an hour old. The endpoint shares the per-IP limit of the `/i/` and `/q/` pages.

A request that runs no script, such as `curl` or an email scanner, records nothing. Any visit to `/admin` sets `quoteflare:owner` in that browser's `localStorage`, and the link pages send no beacon while it is set. Clear site data to count a browser again.

The first view also sends a push, such as "INV-2026-0007 was opened by Acme", to at most 5 subscribed devices, newest first. It runs after the response, so a push failure does not affect the count. Devices the push service reports as gone are deleted. Nothing is sent without both VAPID keys.

The admin invoice page has a Timeline card and the quote page an Activity card. Each lists the record's events and its emails with their Resend status (sent, delivered, bounced, marked as spam or failed), newest first. Times in the admin and the lead summary use the time zone set under Settings, General. Delivery statuses arrive through the Resend webhook. The invoice and quote lists have a "Last viewed" column, hidden until you turn it on under View. `get_invoice` and `get_quote` return the same timeline, with times in UTC.

A client page shows one row of totals for each currency the client has invoices in. Billed counts invoices that are not draft or void. Paid counts paid invoices in full plus paid advances on sent and overdue ones. Outstanding is billed minus paid. Average days to pay runs from the issue date to the paid date, over paid invoices with a recorded date, and shows how many it counted. `get_client` returns the same totals when the key can read invoices. The page also lists the client's recurring schedules, and starts a new invoice or quote with the client chosen. The client list shows what each client owes in the base currency and the issue date of their latest invoice that is not draft or void.

## Saving leads

`/admin/leads/new` saves a profile from a shared link. It reads `url` and `text` from the query string, parses whichever holds a profile link, and shows the platform and handle. A profile that is already saved opens its lead with an "Already saved" message. Anything that is not a profile link shows an error and a field to correct it.

Everything sits behind Cloudflare Access, so set the Access session duration for `/admin/*` to at least 7 days. A shorter session sends the share through a one-time PIN each time.

### Android

`public/site.webmanifest` declares a Web Share Target, so the installed app appears in the share menu.

1. Open `https://<your domain>/admin` in Chrome and sign in.
2. Open the menu and choose "Install app".
3. In Instagram, Facebook, TikTok or LinkedIn, share a profile and pick Quoteflare, then tap Save.

Chrome reads the share target when it installs the app. Reinstall the app after the manifest changes.

### iPhone

iOS Safari does not support Web Share Target (WebKit bug 194593), so the share goes through an Apple Shortcut.

1. Open Shortcuts and create a new shortcut named "Save lead".
2. In its settings turn on "Show in Share Sheet" and accept URLs and text.
3. Add the "URL Encode" action, with "Shortcut Input" as its input.
4. Add a "Text" action containing `https://<your domain>/admin/leads/new?url=` followed by the URL Encode result.
5. Add the "Open URLs" action with that text.

To share the shortcut, open its menu, choose Share, then "Copy iCloud Link".

### Desktop bookmarklet

Create a bookmark whose address is the line below, with your domain in place of `<your domain>`. Clicking it opens the save page for the profile in the current tab.

```text
javascript:(()=>{window.open('https://<your domain>/admin/leads/new?url='+encodeURIComponent(location.href),'_blank')})()
```

### Lead notifications on your phone (optional)

The morning lead summary can also arrive as a push notification. It goes out in the same daily step as the email, once a day per device, and only when a lead is due and the "Send a morning lead summary" switch is on. A run pushes to at most 5 devices, the ones that waited longest first. A device counts as done for the day once a push to it is tried, even if the push service rejected it.

1. Generate a key pair with `bun scripts/generate-vapid-keys.ts`.
2. Set `VAPID_PUBLIC_KEY` as a variable in the Cloudflare dashboard, or in `wrangler.production.toml`.
3. Store the private key with `bunx wrangler secret put VAPID_PRIVATE_KEY -c wrangler.production.toml`, and deploy.
4. On each device, open Settings and tap "Enable notifications on this device". On an iPhone, add Quoteflare to the Home Screen first and open it from there, because iOS only allows push for installed apps.

A device that revokes permission or uninstalls the app is removed after the next send, when the push service answers 404 or 410. "Turn off notifications on this device" removes it at once. For local testing, put both keys in `.dev.vars`.

## Email

Invoices are emailed through Resend's REST API (`src/server/email.ts`). Setup:

- Verify the sending domain in Resend and add the DKIM and SPF records it shows in Cloudflare DNS.
- Set `EMAIL_FROM` in `wrangler.toml` to an address on that domain.
- Store the key with `bunx wrangler secret put RESEND_API_KEY`. For local development put it in `.dev.vars`.

The Send to client button on an invoice emails the client a link to `/i/<token>`. A draft becomes `sent` only after Resend accepts the message, so a failed send leaves it a draft. Resending a `sent` or `overdue` invoice reuses the same link. Paid and void invoices cannot be emailed.

Each send writes an `email_log` row with status `pending` before the request, then `sent` with the Resend message ID or `failed` with the error text. The log row ID is also the idempotency key, so a retried request cannot deliver twice.

### Automatic reminders

The daily job (03:30 UTC) first marks every `sent` invoice whose due date is before today as `overdue`. Today, here and everywhere else, is the date in the time zone set under Settings, General. This always runs. It then emails clients about unpaid invoices when "Send automatic reminders" is on in settings, which is off by default. The rules:

- `due_soon`: a `sent` invoice due today or within the next 3 days.
- `overdue_3`: an `overdue` invoice 3 to 9 days past due.
- `overdue_10`: an `overdue` invoice 10 or more days past due.

Each invoice gets each type once. A log row of that type that is not `failed` blocks a repeat, so a failed send is retried the next day but a `pending` row left by an interrupted run is not. The daily job writes a `pending` log row for each reminder and queues one message per row. A queue consumer sends the email in its own invocation, using the log row ID as the idempotency key, and skips a row that is already `sent`, so a message delivered twice sends one email. If the send fails, the consumer marks the row `failed` and throws. The queue retries the message after 30, 60 and 120 seconds, then moves it to `quoteflare-jobs-dlq`, with the row left `failed`. A run queues at most 100 reminders by default (see [Daily job limits](#daily-job-limits)), oldest due date first, and the next run picks up the rest. Reminders that failed before go after the others, so a reminder that keeps failing cannot hold back the rest. Sending a reminder sets `invoices.last_reminder_at`.

Sent quotes get one reminder when they are within 3 days of their validity date, on the same switch. A run queues at most 50 by default and tries quotes whose reminder failed before last.

Links in these emails use `APP_ORIGIN` (a var set in the dashboard, and in the `[vars]` example in `wrangler.toml` locally), because a cron run has no request to read the origin from.

### Recurring invoices

`/admin/recurring` holds schedules: a client, line items, an interval (weekly, monthly, quarterly or yearly), the next run date and an "auto send" switch. After the reminders, the daily job creates one invoice for each active schedule whose next run date is today or earlier. The issue date is today and the due date is today plus the "Payment term (days)" setting. The tax rate and currency come from settings at run time. A schedule ends never, on a date, or after a number of runs, and an ended one shows "Ended". The editor previews the next three run dates with the amount, and "Add from a service" copies the name, price, minimum quantity and taxable flag of a service billed at the schedule's interval into a line.

The invoice, its lines, the invoice number and the new run date are written in one D1 batch that applies only while the schedule still has the run date the job read, so a repeated run cannot create a second invoice for a period. If several periods were missed, the job creates one invoice and moves the run date to the first date after today. Month steps clamp to the last day of a shorter month and do not return to the original day afterwards.

With auto send on, the invoice is emailed through the same function as the "Send to client" action, which marks it `sent` and writes an `email_log` row. If that send fails, the invoice stays a draft and the schedule still advances. Paused schedules and schedules whose client is archived are skipped. The daily job queues one `recurring-run` message per due schedule, 25 at most by default, oldest first, and the rest are picked up the next day. Each message carries the run date the job read, and the consumer creates the invoice only while the schedule still has that date, so a message delivered twice creates one invoice. If the batch fails, the consumer throws and the queue retries it. A failed email does not throw, because the invoice already exists: it stays a draft.

### Daily job limits

The Workers Free plan allows 50 D1 queries (a batch counts as one) and 50 external subrequests per invocation. The daily job only finds work and queues it, so its worst case is 20 queries and 17 fetches (one for the exchange rates and up to 16 `sendBatch` calls of 100 messages). Each queue message runs in its own invocation, and none uses more than 10 queries or 1 fetch. The table in `src/jobs/daily.ts` lists each step, and a test in `src/jobs/daily.test.ts` fills every step past its cap and counts both.

Queues on the free plan allows 10,000 operations a day. A message costs three (write, read, delete), and a retry costs more, so about 3,300 messages fit. The defaults queue about 200 messages a day, and every cap at its maximum queues 1,600.

You can change the caps with these vars. Set them in the Cloudflare dashboard, or in the `[vars]` block of `wrangler.production.toml`.

| Var                            | Caps                              | Default | Maximum |
| ------------------------------ | --------------------------------- | ------- | ------- |
| `DAILY_RECURRING_LIMIT`        | Invoices created from schedules   | 25      | 100     |
| `DAILY_INVOICE_REMINDER_LIMIT` | Invoice reminder emails           | 100     | 500     |
| `DAILY_QUOTE_REMINDER_LIMIT`   | Quote reminder emails             | 50      | 500     |
| `DAILY_PUSH_DEVICE_LIMIT`      | Devices sent the lead digest push | 20      | 500     |

A value that is not a positive whole number is ignored, and one above the maximum is lowered to it. Both log a warning. Emails go to Resend one per message, so its sending limits also apply to large caps.

## HTTP API

`src/server.ts` sends every path under `/api/` to a Hono app (`src/api/app.ts`). All other paths go to the TanStack Start app. Unknown `/api/` paths return a JSON 404 and unexpected errors return a generic JSON 500.

- `POST /api/webhooks/resend` updates `email_log.status` to `delivered`, `bounced` or `complained` for the row whose `provider_id` matches the event's `email_id`. The request must carry valid `svix-id`, `svix-timestamp` and `svix-signature` headers, signed with `RESEND_WEBHOOK_SECRET` and at most 5 minutes old, or it gets a 401 and nothing changes. A signed body that is not valid JSON gets a 400. A `delivered` event only replaces `sent`, so it cannot hide a bounce or complaint. Other event types and unknown email IDs get a 200 and change nothing.
- `POST /api/views` takes `{ kind: "invoice" | "quote", token }` from the client link pages and counts a view. It answers 204 whatever the token matched. See [Views, timeline and client totals](#views-timeline-and-client-totals).
- `GET /api/public/services` returns the same active catalog the calculator uses.
- `POST /api/public/quote` takes the calculator's request (`name`, `email`, optional `message`, `turnstileToken`, `selections`), verifies Turnstile, recomputes the total from current prices and stores the quote. It returns 201 with `{ ok: true, id }`, or 400 with `{ ok: false, error }`.

Browsers may call `/api/public/*` from the origins in `ALLOWED_ORIGINS`, a comma separated var in `wrangler.toml`. Other origins get no CORS headers. The webhook has no CORS headers.

Setup for the webhook:

- Add a webhook in the Resend dashboard that points at `https://<your domain>/api/webhooks/resend` and subscribes to `email.delivered`, `email.bounced` and `email.complained`.
- Copy its signing secret (starts with `whsec_`) and store it with `bunx wrangler secret put RESEND_WEBHOOK_SECRET`. Locally put it in `.dev.vars`.
- `/api/*` is not behind Cloudflare Access, so keep it off any Access policy that covers the whole domain.

## MCP server

The Worker serves the Model Context Protocol at two paths, so Claude Code and other agents can read and change your records through tools. `/api/mcp` takes an API key in a bearer header. `/mcp` is for clients that only sign in with OAuth, such as ChatGPT, and goes through Cloudflare Access (see Connecting with OAuth). It uses `@modelcontextprotocol/server`, builds a new server for each request and keeps no session. Clients on protocol 2025-06-18 and 2026-07-28 both work. The server lists its icons in `serverInfo.icons`. Claude does not read them as of December 2026 ([anthropics/claude-ai-mcp#152](https://github.com/anthropics/claude-ai-mcp/issues/152)) and shows the favicon of the root domain instead.

### Keys

Create a key in `/admin/settings` on the Integrations tab. The key is shown once, and the database keeps only its hash and prefix. Each area (clients, invoices, quotes, recurring, leads, catalogue) is set to none, read or write, and write includes read. A change to a key's levels, or revoking it, applies from its next request. A key lists only the tools its levels allow.

A client that reads a record sends it to its model provider. That includes client names, emails, addresses and amounts, and the text people typed into the public calculator.

### Connecting Claude Code

```bash
claude mcp add --transport http quoteflare https://<your domain>/api/mcp --header "Authorization: Bearer <your key>"
```

`claude mcp list` should then report the server as connected. Locally, use `http://localhost:3000/api/mcp` with a key made on the dev server.

`APP_ORIGIN` must be set on a deployed Worker. Without it, the endpoint accepts only loopback requests.

Cursor takes the same URL with the header under `headers` in `mcp.json`. Claude Desktop and claude.ai take it as a custom connector, with an `Authorization` request header whose value starts with `Bearer `.

### Connecting with OAuth

`/mcp` serves clients that cannot send a header and sign in with OAuth instead. Cloudflare Access Managed OAuth runs the sign-in. After it, Access forwards each request to the Worker with a JWT in `Cf-Access-Jwt-Assertion`. The Worker checks that JWT against `ACCESS_MCP_AUD`, the audience tag of a separate Access application for `/mcp`. It reads only that header. The `CF_Authorization` cookie does not count on `/mcp`, and neither does a token for the `/admin` application. Without `ACCESS_MCP_AUD` the Worker answers `/mcp` with a 404.

A signed-in caller acts as you, with write on every area. It has no key, so `whoami` reports `"kind": "access"` and your email, and `mcp_writes` and `/admin/approvals` name it as "Access login (<your email>)". Changes still wait for approval as they do for a key.

Setup, once:

1. In Zero Trust, create a self-hosted Access application for `<your domain>/mcp`, separate from the `/admin` one, with one Allow policy for your email.
2. In its Additional settings, turn on Managed OAuth. Set the access token lifetime to 15 minutes and the grant session to 2 weeks. Allow localhost and loopback clients, and add the callback URI of each hosted client, copied exactly from that client's setup screen.
3. Copy the application's audience tag and store it with `bunx wrangler secret put ACCESS_MCP_AUD`, then deploy.
4. Add `https://<your domain>/mcp` as a connector in the client and sign in with the Access one-time PIN.

A client finds the sign-in from Access's 401 on `/mcp`. Its `WWW-Authenticate` header points to `/.well-known/cloudflare-access-protected-resource/mcp`, which names `https://<team>.cloudflareaccess.com` as the authorization server. The app's own `/.well-known/oauth-authorization-server` is not used and returns 404.

The client needs RFC 8707 support, because it must send the `resource` parameter. ChatGPT does. `/api/mcp` is unaffected, so keep it off the `/mcp` application and off any policy that covers the whole domain.

### Tools

| Tool                       | Returns                                                                   | The key needs                                |
| -------------------------- | ------------------------------------------------------------------------- | -------------------------------------------- |
| `whoami`                   | The key or Access login, and its levels                                   | any key                                      |
| `get_defaults`             | Currency, approved currencies, exchange rates, tax rate, payment term     | any key                                      |
| `get_overview`             | The dashboard figures, limited to the areas the key can read              | read on invoices, quotes, recurring or leads |
| `list_clients`             | Clients, with `query` and `status`                                        | clients read                                 |
| `get_client`               | One client, plus its invoices and lead when the key can read those        | clients read                                 |
| `list_invoices`            | Invoices with totals and days overdue                                     | invoices read                                |
| `get_invoice`              | One invoice with lines, totals, advance, notes, payment link and timeline | invoices read                                |
| `list_quotes`              | Quotes, with `query`, `status` and creation dates                         | quotes read                                  |
| `get_quote`                | One quote with message, items and timeline, plus its invoice              | quotes read                                  |
| `export_quotes_csv`        | Matching quotes as the admin CSV, not paged                               | quotes read                                  |
| `preview_quote_schedule`   | The schedule a quote's recurring items would start. Saves nothing         | quotes read                                  |
| `list_recurring_schedules` | Schedules, with `query` and `status`                                      | recurring read                               |
| `get_recurring_schedule`   | One schedule with its items                                               | recurring read                               |
| `list_leads`               | Leads, with `query`, `status`, `due` and saved dates                      | leads read                                   |
| `get_lead`                 | One lead with note and history, plus its client and quote                 | leads read                                   |
| `find_lead`                | The saved lead for a link, handle or number, or `null`                    | leads read                                   |
| `get_lead_stats`           | Steps and rates per platform over 30, 90 or 365 days                      | leads read                                   |
| `list_services`            | Services and their categories                                             | catalogue read                               |
| `get_service`              | One service with options and requirements                                 | catalogue read                               |
| `list_packages`            | Packages and their categories                                             | catalogue read                               |
| `get_package`              | One package with the services it preselects                               | catalogue read                               |
| `preview_calculator`       | The public calculator price for a selection or package                    | catalogue read                               |
| `list_approvals`           | The key's own approval requests, with `status`                            | any key                                      |
| `get_approval`             | One of the key's requests, with the change and its result                 | any key                                      |

All of those only read. Amounts are `{ "amount": 125000, "formatted": "LKR 1,250.00" }`, with `amount` in minor units. Records carry an `adminUrl`. Services and packages have no page of their own, so theirs points to the list. A part of a result that comes from an area the key cannot read is left out.

Every `list_` tool takes `limit` (default 25, maximum 100) and `offset`, and returns `total`, the number of rows that match. Date filters are `YYYY-MM-DD` and include both ends. List rows leave out messages, notes, descriptions and line items. Read those with the `get_` tool. Clients have no creation date, so `list_clients` has no date filter.

An invoice is overdue when it is marked `overdue`, or is `sent` and past its due date, as on the dashboard. `list_invoices` takes `overdue` and `minDaysOverdue`. "More than 30 days overdue" is `minDaysOverdue: 31`.

No result contains a public link token, a key hash, push subscription keys, the bank fields or the payment instructions. Settings, including the logo, have no tools and no permission area. Change them in the admin. `get_defaults` returns only the values a new invoice starts from.

### Tools that write

| Tool                        | Does                                                   | The key needs                          |
| --------------------------- | ------------------------------------------------------ | -------------------------------------- |
| `create_client`             | Adds a client                                          | clients write                          |
| `update_client`             | Changes the fields sent                                | clients write                          |
| `archive_client`            | Archives a client                                      | clients write                          |
| `restore_client`            | Restores a client                                      | clients write                          |
| `create_invoice_draft`      | Makes a draft. Uses up an invoice number               | invoices write                         |
| `update_invoice_draft`      | Changes the fields sent on a draft                     | invoices write                         |
| `change_invoice_status`     | Marks an invoice paid or void                          | invoices write                         |
| `set_advance_paid`          | Marks an advance paid or unpaid. Always needs approval | invoices write                         |
| `create_quote`              | Adds a quote. With `leadId`, wins the lead             | quotes write, and leads write for that |
| `update_quote`              | Changes the items, discount, note or quote text        | quotes write                           |
| `dismiss_quotes`            | Dismisses quotes                                       | quotes write                           |
| `reopen_quote`              | Reopens a dismissed quote                              | quotes write                           |
| `convert_quote_to_invoice`  | Makes a draft invoice, and the client if needed        | quotes, invoices and clients write     |
| `create_recurring_schedule` | Adds a schedule. From a quote, may add the client      | recurring write, and clients for that  |
| `update_recurring_schedule` | Changes the fields sent                                | recurring write                        |
| `pause_recurring_schedule`  | Pauses a schedule                                      | recurring write                        |
| `resume_recurring_schedule` | Resumes a schedule                                     | recurring write                        |
| `save_lead`                 | Saves a profile. An existing one is returned unchanged | leads write                            |
| `update_lead`               | Changes the name or note                               | leads write                            |
| `apply_lead_action`         | Records a step, such as `replied`                      | leads write                            |
| `make_client_from_lead`     | Makes a client from a lead that replied                | leads and clients write                |
| `create_service`            | Adds a service                                         | catalogue write                        |
| `update_service`            | Changes the fields sent                                | catalogue write                        |
| `set_service_active`        | Archives or restores a service                         | catalogue write                        |
| `reorder_services`          | Changes the calculator order                           | catalogue write                        |
| `save_service_categories`   | Replaces the list of service categories                | catalogue write                        |
| `create_package`            | Adds a package                                         | catalogue write                        |
| `update_package`            | Changes the fields sent                                | catalogue write                        |
| `set_package_active`        | Archives or restores a package                         | catalogue write                        |
| `reorder_packages`          | Changes the calculator order                           | catalogue write                        |
| `save_package_categories`   | Replaces the list of package categories                | catalogue write                        |
| `import_catalog`            | Adds many services and packages. Dry run by default    | catalogue write                        |

An update tool reads the record, applies the fields sent and saves it. A list of items replaces the whole list. Inputs for money are decimal strings in major units, such as `"1250.00"`.

Catalogue changes run at once, without approval, and the public calculator shows them.

`update_service` keeps the option groups, options and required services that are not sent. A list that is sent replaces the saved one, so send every entry to keep with its `id`. An option left out, or sent without its `id`, is retired, and packages that chose it lose it. If only the groups are sent, the options follow a renamed group and lose a removed one.

The two category tools replace the whole list, as the admin dialogs do. Include every category to keep, with its `id`. A category that still has services or packages cannot be removed.

`import_catalog` takes the same content as the file for `bun run services:import`, with prices and option values as strings. It only reports unless `dryRun` is false. A service or package whose name exists is skipped.

No tool sends email. Every successful change adds a row to `mcp_writes`, and the Integrations tab shows the last 20. A call that fails or changes nothing adds none. `dismiss_quotes`, the reorder tools, the category tools and `import_catalog` add one row that lists the records they touched. A dry run adds none. If the row cannot be saved, the tool still reports the change and the Worker logs the error.

### Changes that wait for approval

These could lead to an email to a client, or change how you are paid or how much a client is asked to pay. The tool stores the call as a request in `mcp_approvals` and answers with `"status": "pending_approval"`, the reason and a link to the request. Nothing else changes until you approve it.

- Moving an invoice to `sent` or `overdue`, including from `paid`.
- Creating or editing a recurring schedule with auto send on, or resuming one. Turning auto send off runs at once.
- Restoring a client who has an active auto send schedule.
- Changing a client's email address.
- Changing the items, discount or a text field the client sees (company, project title and subtitle, intro, terms) on a sent or expired quote. A change to the admin note alone runs at once.
- Setting, changing or clearing an invoice's notes or payment link.
- Every `set_advance_paid` call.

`approvalReason` in `src/lib/mcp-approvals.ts` holds these rules.

Requests are listed at `/admin/approvals`, and the sidebar shows how many are pending. A request shows the change field by field, with the old and new values, the client and the amount. Approving runs the stored input through the same tool, as the key that asked, and adds the usual `mcp_writes` row. Approving does not send email either.

Approval fails, and the request is marked `failed` with the reason, when:

- the records it touches changed after the request. The tool stores a SHA-256 of them and compares it again.
- the key that asked was revoked, or no longer has the levels the tool needs.
- a rule such as "only drafts can be edited" no longer passes.

A request runs at most once. Approving claims it with a conditional update from `pending` to `executing`, so a second approval finds it taken. A request that is not decided within 24 hours expires. `list_approvals` and `get_approval` show a key only its own requests.

### Checks on each request

Both endpoints check these in order:

1. `src/server.ts` allows 60 requests a minute per IP (`API_LIMITER`), then answers 429. The two paths share the limit.
2. On `/mcp` only, a Worker without `ACCESS_MCP_AUD` answers 404.
3. `Host` must be the host of `APP_ORIGIN`, and `Origin`, when a client sends one, must be its origin. Loopback names pass only when the request URL is itself loopback. Otherwise the answer is 403.
4. On `/api/mcp`, the bearer key must exist and not be revoked. On `/mcp`, the `Cf-Access-Jwt-Assertion` header must hold a valid Access JWT for `ACCESS_MCP_AUD`. Otherwise the answer is 401.
5. A body over 1.5 MB gets a 413.

`src/mcp/handler.ts` holds both handlers. `src/server.ts` routes `/mcp` to `handleAccessMcp` before the TanStack Start app, and `/api/mcp` reaches `handleMcp` through the Hono app.

No CORS headers are sent and replies are `Cache-Control: no-store`. A tool that fails unexpectedly returns "Something went wrong." and the error is logged without the request headers.

### Adding a tool

Tools live in `src/mcp/tools`, one file per area, and `TOOLS` in `src/mcp/server.ts` lists them with the permissions each needs. A tool parses its input, calls a function in `src/server` and picks the fields to return. A tool that writes uses `defineWriteTool` from `src/mcp/write.ts`, which records the change. It never spreads a database row. `src/mcp/coverage.test.ts` maps every server function to its tools or to a reason for leaving it out, and fails when one is unmapped. `src/mcp/mcp.test.ts`, `src/mcp/write-tools.test.ts` and `src/mcp/approvals.test.ts` call the tools over the real transport, and `src/mcp/access-mcp.test.ts` does the same for `/mcp` with locally signed Access JWTs.

A write that can need approval calls `requireApproval` from `src/mcp/approval.ts` before it writes, on every path, with the reason from `approvalReason` (or null), the records it read and a summary for the owner. With a reason, the call becomes a request. When the owner approves, the tool runs again and the same call checks the records. `src/mcp/no-email.test.ts` follows the imports from the MCP code and fails if any module reached calls `sendInvoiceEmail` or `sendQuoteToClient`.

## Limits and error handling

- Public inputs reject unknown fields. The quote request schema is strict, so a `total` or any other extra key returns a 400.
- `/api/public/*` and `/api/webhooks/*` reject bodies over 64 KB with a 413 before parsing them. The calculator's quote server function applies the same limit.
- Unknown pages show a 404 page and unexpected errors show a generic 500 page. Neither shows error details. Errors are logged to the Worker console, which feeds observability.
- `/robots.txt` is a static file that disallows the whole site.
- A visitor's quote request saves the quote and queues a `quote-submitted` message, and a consumer sends the two emails. If the queue refuses the message, the request still succeeds and the Worker logs the error.
- Each daily step runs even when an earlier one throws. A failed step logs `daily: <step> failed` with the error. After the last step the job logs `daily: job failed` and rejects with the error, or with an `AggregateError` when several steps failed, so the cron invocation shows as failed in observability.

## Backups

```bash
bun run db:export         # remote database to backups/quoteflare-<UTC timestamp>.sql
bun run db:export:local   # local database, same format
```

`backups/` is gitignored. Export files hold client and invoice data, so keep them off shared storage. Restore into an empty database with `wrangler d1 execute DB --remote --file=<export>.sql`. The export blocks the database while it runs, which takes a moment at this size. D1 Time Travel also restores the database to any point in the last 7 days:

```bash
bunx wrangler d1 time-travel info DB
bunx wrangler d1 time-travel restore DB --timestamp=<unix timestamp>
```

## Usage

Free plan limits are 100,000 Worker requests, 5 million D1 rows read and 100,000 D1 rows written per day. `bunx wrangler d1 info DB` prints the last 24 hours of D1 activity. Worker request counts are in the dashboard under Workers & Pages, quoteflare, Metrics.

## IDs

Every database ID is a CUID (CUID2, 24 characters) created with `createId` from `src/lib/id.ts`. ESLint rejects `crypto.randomUUID`. The only fixed ID is `main`, the key of the single settings row.
