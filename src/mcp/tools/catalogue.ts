import { z } from 'zod'
import type { Db } from '#/db'
import {
  packageSelections,
  PRICING_ERROR_MESSAGES,
  priceSelections,
} from '#/lib/calculator'
import { bpsToPercent } from '#/lib/decimal'
import { matchesQuery, paginate } from '#/lib/list-filters'
import {
  emptyPackage,
  packageSchema,
  toPackageFormValues,
} from '#/lib/packages'
import {
  BILLINGS,
  categoriesSchema,
  emptyService,
  OPTION_SELECTIONS,
  PRICING_MODES,
  regroupOptions,
  reorderSchema,
  serviceSchema,
  toServiceFormValues,
} from '#/lib/services'
import { DEFAULT_CURRENCY } from '#/lib/settings'
import { loadCalculatorCatalog } from '#/server/calculator'
import {
  listPackageCategories,
  listPackages,
  reorderPackages,
  savePackage,
  savePackageCategories,
  setPackageActive,
  type PackageRow,
} from '#/server/packages'
import {
  listCategories,
  listServices,
  reorderServices,
  saveCategories,
  saveService,
  setServiceActive,
  type ServiceRow,
} from '#/server/services'
import { ImportError, importServices } from '#/server/services-import'
import { byId, idInput, pageShape, queryInput } from '../inputs'
import { breakdownResult } from '../pricing-results'
import {
  CHANGE,
  CREATE,
  CREATE_ONCE,
  money,
  READ_ONLY,
  ToolError,
  type AdminUrls,
} from '../results'
import { defineTool, type ToolContext } from '../tool'
import { defineWriteTool, parseInput, unwrap } from '../write'

const statusInput = z
  .enum(['active', 'archived', 'all'])
  .optional()
  .describe('Defaults to all.')

const categoryInput = idInput(
  'Only this category. IDs are in the categories of any result of this tool.',
).optional()

// Service prices are stored in the business currency.
const businessCurrency = async (db: Db) =>
  (await db.query.settings.findFirst())?.currency ?? DEFAULT_CURRENCY

const serviceSummary = (
  service: ServiceRow,
  currency: string,
  urls: AdminUrls,
) => ({
  id: service.id,
  name: service.name,
  categoryId: service.categoryId,
  categoryName: service.categoryName,
  unitLabel: service.unitLabel,
  unitPrice: money(service.unitPrice, currency),
  pricingMode: service.pricingMode,
  billing: service.billing,
  active: service.active,
  isPrivate: service.isPrivate,
  alwaysIncluded: service.alwaysIncluded,
  adminUrl: urls.page('services'),
})

const packageSummary = (row: PackageRow, urls: AdminUrls) => ({
  id: row.id,
  name: row.name,
  categoryId: row.categoryId,
  categoryName: row.categoryName,
  active: row.active,
  isPrivate: row.isPrivate,
  serviceCount: row.items.length,
  adminUrl: urls.page('packages'),
})

const serviceDetail = (
  service: ServiceRow,
  currency: string,
  urls: AdminUrls,
) => ({
  ...serviceSummary(service, currency, urls),
  description: service.description,
  note: service.note,
  minQuantity: service.minQuantity,
  maxQuantity: service.maxQuantity,
  quantityStep: service.quantityStep,
  taxable: service.taxable,
  estimatedDaysMin: service.estimatedDaysMin,
  estimatedDaysMax: service.estimatedDaysMax,
  requires: service.requires.map((r) => ({
    id: r.id,
    name: r.name,
    adminUrl: urls.page('services'),
  })),
  optionGroups: service.groups.map((g) => ({
    id: g.id,
    name: g.name,
    selection: g.selection,
    required: g.required,
    adminUrl: urls.page('services'),
  })),
  options: service.options.map((o) => ({
    id: o.id,
    groupId: o.groupId,
    name: o.name,
    ...(o.modifierType === 'flat'
      ? {
          modifierType: o.modifierType,
          amount: money(o.modifierValue, currency),
        }
      : {
          modifierType: o.modifierType,
          percent: bpsToPercent(o.modifierValue),
        }),
    adminUrl: urls.page('services'),
  })),
})

const packageDetail = (row: PackageRow, urls: AdminUrls) => ({
  ...packageSummary(row, urls),
  description: row.description,
  items: row.items.map((item) => ({
    serviceId: item.serviceId,
    serviceName: item.serviceName,
    quantity: item.quantity,
    optionIds: item.optionIds,
  })),
})

const categoryRows = (
  categories: { id: string; name: string }[],
  adminUrl: string,
) => categories.map((c) => ({ id: c.id, name: c.name, adminUrl }))

async function findService({ db }: ToolContext, id: string) {
  const service = (await listServices(db, 'all')).find((s) => s.id === id)
  if (!service) throw new ToolError('Service not found.')
  return service
}

async function findPackage({ db }: ToolContext, id: string) {
  const found = (await listPackages(db, 'all')).find((p) => p.id === id)
  if (!found) throw new ToolError('Package not found.')
  return found
}

async function writtenService(context: ToolContext, id: string) {
  const [service, currency] = await Promise.all([
    findService(context, id),
    businessCurrency(context.db),
  ])
  return {
    target: id,
    result: { service: serviceDetail(service, currency, context.urls) },
  }
}

async function writtenPackage(context: ToolContext, id: string) {
  const found = await findPackage(context, id)
  return {
    target: id,
    result: { package: packageDetail(found, context.urls) },
  }
}

const wholeNumber = z.number().int().min(0).max(999_999)
const days = z.number().min(0).max(999).nullable().optional()

const serviceFields = {
  description: z.string().optional(),
  note: z.string().optional().describe('A short note shown to visitors.'),
  unitLabel: z.string().optional().describe('For example "hour" or "page".'),
  unitPrice: z
    .string()
    .optional()
    .describe(
      'Major units of the business currency as a decimal string, for example "1250.00". May be "" when pricingMode is custom.',
    ),
  pricingMode: z
    .enum(PRICING_MODES)
    .optional()
    .describe('custom means the price is set on each quote.'),
  billing: z.enum(BILLINGS).optional(),
  categoryId: z
    .string()
    .max(64)
    .optional()
    .describe('A category ID from list_services, or "" for none.'),
  minQuantity: wholeNumber.optional(),
  maxQuantity: wholeNumber
    .nullable()
    .optional()
    .describe('null means no maximum.'),
  quantityStep: wholeNumber.optional(),
  taxable: z.boolean().optional(),
  isPrivate: z.boolean().optional().describe('Hidden from visitors.'),
  alwaysIncluded: z
    .boolean()
    .optional()
    .describe('Added to every calculator price.'),
  estimatedDaysMin: days.describe('Half days are allowed. null clears it.'),
  estimatedDaysMax: days.describe('Half days are allowed. null clears it.'),
  requires: z
    .array(z.string().min(1).max(64))
    .optional()
    .describe('IDs of services that come with this one. The whole list.'),
  groups: z
    .array(
      z.strictObject({
        id: z.string().optional().describe('Keep it for an existing group.'),
        name: z.string(),
        selection: z.enum(OPTION_SELECTIONS),
        required: z.boolean(),
      }),
    )
    .optional()
    .describe('Every option group to keep.'),
  options: z
    .array(
      z.strictObject({
        id: z.string().optional().describe('Keep it for an existing option.'),
        name: z.string(),
        modifierType: z.enum(['flat', 'percent']),
        modifierValue: z
          .string()
          .describe(
            'For flat, major units such as "25.00". For percent, a percentage such as "12.5".',
          ),
        group: z.string().describe('The name of a group, or "" for none.'),
      }),
    )
    .optional()
    .describe('Every option to keep.'),
}

type ServiceInput = z.output<z.ZodObject<typeof serviceFields>> & {
  name?: string
}

const numberText = (value: number | null) =>
  value === null ? '' : String(value)

/** The fields sent, with numbers as text, as the form schema takes them. */
const serviceValues = ({
  minQuantity,
  maxQuantity,
  quantityStep,
  estimatedDaysMin,
  estimatedDaysMax,
  ...rest
}: ServiceInput) => ({
  ...rest,
  ...(minQuantity !== undefined && { minQuantity: String(minQuantity) }),
  ...(maxQuantity !== undefined && { maxQuantity: numberText(maxQuantity) }),
  ...(quantityStep !== undefined && { quantityStep: String(quantityStep) }),
  ...(estimatedDaysMin !== undefined && {
    estimatedDaysMin: numberText(estimatedDaysMin),
  }),
  ...(estimatedDaysMax !== undefined && {
    estimatedDaysMax: numberText(estimatedDaysMax),
  }),
})

const packageFields = {
  description: z.string().optional(),
  categoryId: z
    .string()
    .max(64)
    .optional()
    .describe('A category ID from list_packages, or "" for none.'),
  isPrivate: z.boolean().optional().describe('Hidden from visitors.'),
}

const packageItemsInput = z
  .array(
    z.strictObject({
      serviceId: idInput('The service ID.'),
      quantity: z.number().int().describe('A whole number, 1 or higher.'),
      optionIds: z
        .array(z.string().min(1).max(64))
        .optional()
        .describe('Options of that service. Defaults to none.'),
    }),
  )
  .describe('Every service in the package, in order.')

const packageItemValues = (items: z.output<typeof packageItemsInput>) =>
  items.map((item) => ({
    serviceId: item.serviceId,
    quantity: String(item.quantity),
    optionIds: item.optionIds ?? [],
  }))

const categoryListInput = z.strictObject({
  categories: z
    .array(
      z.strictObject({
        id: z.string().optional().describe('Keep it for an existing category.'),
        name: z.string(),
      }),
    )
    .describe('Every category to keep, in order.'),
})

const orderInput = (of: string) =>
  z.strictObject({
    ids: z
      .array(z.string().min(1).max(64))
      .describe(`${of} IDs in their new order.`),
  })

const activeInput = (description: string) =>
  z.strictObject({
    id: idInput(description),
    active: z.boolean().describe('false archives it, true restores it.'),
  })

// The IDs a category save touched, or null when there was nothing to change.
const categoryTarget = (before: { id: string }[], after: { id: string }[]) =>
  [...new Set([...before, ...after].map((c) => c.id))].join(',') || null

const importName = z.string()

const importInput = z.strictObject({
  dryRun: z
    .boolean()
    .optional()
    .describe('Defaults to true, which only reports. false writes.'),
  categories: z.array(importName).optional(),
  services: z.array(
    z.strictObject({
      name: importName,
      description: z.string().optional(),
      note: z.string().optional(),
      unitLabel: z.string().optional(),
      price: z
        .string()
        .optional()
        .describe('Major units as a decimal string, for example "100.00".'),
      pricingMode: z.enum(PRICING_MODES).optional(),
      billing: z.enum(BILLINGS).optional(),
      category: z.string().optional().describe('A category name.'),
      minQuantity: wholeNumber.optional(),
      maxQuantity: wholeNumber.optional(),
      quantityStep: wholeNumber.optional(),
      taxable: z.boolean().optional(),
      estimatedDays: z
        .array(z.number())
        .length(2)
        .optional()
        .describe('Minimum and maximum.'),
      requires: z.array(importName).optional().describe('Service names.'),
      optionGroups: z
        .array(
          z.strictObject({
            name: importName,
            selection: z.enum(OPTION_SELECTIONS).optional(),
            required: z.boolean().optional(),
          }),
        )
        .optional(),
      options: z
        .array(
          z.strictObject({
            name: importName,
            type: z.enum(['flat', 'percent']).optional(),
            value: z.string().describe('An amount or a percentage.'),
            group: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
  packageCategories: z.array(importName).optional(),
  packages: z
    .array(
      z.strictObject({
        name: importName,
        description: z.string().optional(),
        category: z.string().optional(),
        items: z.array(
          z.strictObject({
            service: importName.describe('A service name.'),
            quantity: wholeNumber.optional(),
            options: z.array(importName).optional().describe('Option names.'),
          }),
        ),
      }),
    )
    .optional(),
})

async function runImport(
  { db }: ToolContext,
  catalog: unknown,
  dryRun: boolean,
) {
  try {
    return await importServices(db, catalog, { dryRun })
  } catch (error) {
    if (error instanceof ImportError) throw new ToolError(error.message)
    throw error
  }
}

/** Gives each name in an import report its ID, where the record exists. */
async function importResult(
  context: ToolContext,
  catalog: unknown,
  dryRun: boolean,
) {
  const { db, urls } = context
  const report = await runImport(context, catalog, dryRun)
  const [services, packages, categories, packageCategories] = await Promise.all(
    [
      listServices(db, 'all'),
      listPackages(db, 'all'),
      listCategories(db),
      listPackageCategories(db),
    ],
  )
  const written: string[] = []
  const named = (
    names: string[],
    rows: { id: string; name: string }[],
    adminUrl: string,
    created: boolean,
  ) => {
    const ids = new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
    return names.map((name) => {
      const id = ids.get(name.toLowerCase())
      if (id && created && !dryRun) written.push(id)
      return { ...(id && { id }), name, adminUrl }
    })
  }
  const servicesUrl = urls.page('services')
  const packagesUrl = urls.page('packages')
  const result = {
    dryRun,
    services: {
      created: named(report.created, services, servicesUrl, true),
      skipped: named(report.skipped, services, servicesUrl, false),
    },
    categories: {
      created: named(report.categoriesCreated, categories, servicesUrl, true),
    },
    packages: {
      created: named(report.packagesCreated, packages, packagesUrl, true),
      skipped: named(report.packagesSkipped, packages, packagesUrl, false),
    },
    packageCategories: {
      created: named(
        report.packageCategoriesCreated,
        packageCategories,
        packagesUrl,
        true,
      ),
    },
  }
  return { target: written.join(',') || null, result }
}

export const catalogueTools = [
  defineTool({
    name: 'list_services',
    title: 'List services',
    description:
      'Services in calculator order, with their categories. Use it to find a service ID. Prices are in the business currency. Private services are not shown to visitors. Options and descriptions are in get_service.',
    needs: { all: [['catalogue', 'read']] },
    annotations: READ_ONLY,
    inputSchema: z.strictObject({
      query: queryInput('the service name or category'),
      status: statusInput,
      categoryId: categoryInput,
      ...pageShape,
    }),
    run: async ({ db, urls }, input) => {
      const [services, categories, currency] = await Promise.all([
        listServices(db, input.status ?? 'all'),
        listCategories(db),
        businessCurrency(db),
      ])
      const { rows, ...page } = paginate(
        services.filter(
          (s) =>
            matchesQuery(input.query, s.name, s.categoryName) &&
            (!input.categoryId || s.categoryId === input.categoryId),
        ),
        input,
      )
      return {
        ...page,
        services: rows.map((s) => serviceSummary(s, currency, urls)),
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          adminUrl: urls.page('services'),
        })),
      }
    },
  }),
  defineTool({
    name: 'get_service',
    title: 'Get a service',
    description:
      'One service with its description, quantity limits, option groups, options and required services. IDs come from list_services. A flat option adds an amount once. A percent option adds a share of unit price times quantity.',
    needs: { all: [['catalogue', 'read']] },
    annotations: READ_ONLY,
    inputSchema: byId('The service ID.'),
    run: async ({ db, urls }, input) => {
      const [services, currency] = await Promise.all([
        listServices(db, 'all'),
        businessCurrency(db),
      ])
      const service = services.find((s) => s.id === input.id)
      if (!service) throw new ToolError('Service not found.')
      return { service: serviceDetail(service, currency, urls) }
    },
  }),
  defineTool({
    name: 'list_packages',
    title: 'List packages',
    description:
      'Packages in calculator order, with their categories. Use it to find a package ID. Private packages are not shown to visitors. Their services are in get_package.',
    needs: { all: [['catalogue', 'read']] },
    annotations: READ_ONLY,
    inputSchema: z.strictObject({
      query: queryInput('the package name or category'),
      status: statusInput,
      categoryId: categoryInput,
      ...pageShape,
    }),
    run: async ({ db, urls }, input) => {
      const status = input.status ?? 'all'
      const [packages, categories] = await Promise.all([
        listPackages(db, 'all'),
        listPackageCategories(db),
      ])
      const { rows, ...page } = paginate(
        packages.filter(
          (p) =>
            matchesQuery(input.query, p.name, p.categoryName) &&
            (status === 'all' || p.active === (status === 'active')) &&
            (!input.categoryId || p.categoryId === input.categoryId),
        ),
        input,
      )
      return {
        ...page,
        packages: rows.map((p) => packageSummary(p, urls)),
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          adminUrl: urls.page('packages'),
        })),
      }
    },
  }),
  defineTool({
    name: 'get_package',
    title: 'Get a package',
    description:
      'One package with its description and the services, quantities and options it preselects. IDs come from list_packages. Option names are in get_service.',
    needs: { all: [['catalogue', 'read']] },
    annotations: READ_ONLY,
    inputSchema: byId('The package ID.'),
    run: async ({ db, urls }, input) => {
      const found = (await listPackages(db, 'all')).find(
        (p) => p.id === input.id,
      )
      if (!found) throw new ToolError('Package not found.')
      return { package: packageDetail(found, urls) }
    },
  }),
  defineTool({
    name: 'preview_calculator',
    title: 'Preview a calculator price',
    description:
      'The price the public calculator would show for a selection, without saving a quote. Send selections or a packageId, not both. With neither, only the always included services are priced. Service and option IDs come from get_service, package IDs from list_packages. Only active, public services and packages can be priced. Also lists what visitors can choose.',
    needs: { all: [['catalogue', 'read']] },
    // Fetches fresh exchange rates when the stored ones are over a day old.
    annotations: { ...READ_ONLY, openWorldHint: true },
    inputSchema: z.strictObject({
      packageId: idInput('Price this package as it starts.').optional(),
      selections: z
        .array(
          z.strictObject({
            serviceId: idInput('The service ID.'),
            quantity: z
              .number()
              .int()
              .min(1)
              .max(1_000_000)
              .optional()
              .describe("Defaults to the service's minimum."),
            optionIds: z.array(z.string().min(1).max(64)).max(50).optional(),
          }),
        )
        .max(100)
        .optional(),
    }),
    run: async ({ db, urls }, input) => {
      if (input.packageId && input.selections) {
        throw new ToolError('Send selections or a packageId, not both.')
      }
      const catalog = await loadCalculatorCatalog(db, undefined, {
        refresh: false,
      })
      const pkg = catalog.packages.find((p) => p.id === input.packageId)
      if (input.packageId && !pkg) throw new ToolError('Package not found.')

      const minimums = new Map(
        catalog.services.map((s) => [s.id, s.minQuantity]),
      )
      const priced = priceSelections(
        catalog,
        pkg
          ? packageSelections(catalog, pkg)
          : (input.selections ?? []).map((s) => ({
              serviceId: s.serviceId,
              quantity: s.quantity ?? minimums.get(s.serviceId) ?? 1,
              optionIds: s.optionIds ?? [],
            })),
      )
      if (!priced.ok) {
        throw new ToolError(
          priced.reason === 'requires'
            ? priced.error
            : priced.errors
                .map((e) =>
                  [e.serviceId, PRICING_ERROR_MESSAGES[e.code]]
                    .filter(Boolean)
                    .join(': '),
                )
                .join(' '),
        )
      }

      return {
        currency: catalog.currency,
        taxRatePercent: bpsToPercent(catalog.taxRateBps),
        rates: catalog.rates,
        selections: priced.selections.map((s) => ({
          serviceId: s.serviceId,
          quantity: s.quantity,
          optionIds: s.optionIds,
        })),
        ...breakdownResult(priced.breakdown, catalog.currency),
        offeredServices: catalog.services.map((s) => ({
          id: s.id,
          name: s.name,
          billing: s.billing,
          adminUrl: urls.page('services'),
        })),
        offeredPackages: catalog.packages.map((p) => ({
          id: p.id,
          name: p.name,
          adminUrl: urls.page('packages'),
        })),
      }
    },
  }),
  defineWriteTool({
    name: 'create_service',
    title: 'Create a service',
    description:
      'Adds a service at the end of the calculator, which shows it at once unless isPrivate is true. A fixed price service needs unitPrice. Check list_services first, so the same service is not added twice.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CREATE,
    inputSchema: z.strictObject({ name: z.string(), ...serviceFields }),
    run: async (context, input) => {
      const values = parseInput(serviceSchema, {
        ...emptyService,
        ...serviceValues(input),
      })
      const { id } = unwrap(await saveService(context.db, values))
      return writtenService(context, id)
    },
  }),
  defineWriteTool({
    name: 'update_service',
    title: 'Update a service',
    description:
      'Changes the fields sent and keeps the rest, and the public calculator shows the change at once. IDs come from list_services. requires, groups and options each replace their whole list, so read get_service first and send every entry to keep, with its id. An option left out, or sent without its id, is retired and packages that chose it lose it. Options of a removed group stay, ungrouped.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CHANGE,
    inputSchema: z.strictObject({
      id: idInput('The service ID.'),
      name: z.string().optional(),
      ...serviceFields,
    }),
    run: async (context, { id, ...input }) => {
      const current = toServiceFormValues(await findService(context, id))
      const sent = serviceValues(input)
      const values = parseInput(serviceSchema, {
        ...current,
        ...(sent.groups && { options: regroupOptions(current, sent.groups) }),
        ...sent,
      })
      unwrap(await saveService(context.db, values))
      return writtenService(context, id)
    },
  }),
  defineWriteTool({
    name: 'set_service_active',
    title: 'Archive or restore a service',
    description:
      'Archives a service, which removes it from the calculator at once, or restores it. IDs come from list_services.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CHANGE,
    inputSchema: activeInput('The service ID.'),
    run: async (context, input) => {
      if (!(await setServiceActive(context.db, input.id, input.active))) {
        throw new ToolError('Service not found.')
      }
      return writtenService(context, input.id)
    },
  }),
  defineWriteTool({
    name: 'reorder_services',
    title: 'Reorder services',
    description:
      'Changes the calculator order of services. Send the IDs of the services to move among their own positions, in the new order. Services left out stay where they are. IDs come from list_services.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CHANGE,
    inputSchema: orderInput('Service'),
    run: async ({ db, urls }, input) => {
      const { ids } = parseInput(reorderSchema, input)
      unwrap(await reorderServices(db, ids))
      return {
        target: ids.join(','),
        result: {
          services: (await listServices(db, 'all')).map((s) => ({
            id: s.id,
            name: s.name,
            active: s.active,
            adminUrl: urls.page('services'),
          })),
        },
      }
    },
  }),
  defineWriteTool({
    name: 'save_service_categories',
    title: 'Save service categories',
    description:
      'Replaces the whole list of service categories. Include every category to keep, with its id from list_services. An entry without an id is added. A category left out is removed, which is refused while it still has services. The order sent is the order shown.',
    needs: { all: [['catalogue', 'write']] },
    annotations: { ...CHANGE, idempotentHint: false },
    inputSchema: categoryListInput,
    run: async ({ db, urls }, input) => {
      const { categories } = parseInput(categoriesSchema, input)
      const before = await listCategories(db)
      unwrap(await saveCategories(db, categories))
      const after = await listCategories(db)
      return {
        target: categoryTarget(before, after),
        result: { categories: categoryRows(after, urls.page('services')) },
      }
    },
  }),
  defineWriteTool({
    name: 'create_package',
    title: 'Create a package',
    description:
      'Adds a package at the end of the calculator, which shows it at once unless isPrivate is true. Service IDs come from list_services and option IDs from get_service. Check list_packages first, so the same package is not added twice.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CREATE,
    inputSchema: z.strictObject({
      name: z.string(),
      ...packageFields,
      items: packageItemsInput,
    }),
    run: async (context, { items, ...input }) => {
      const values = parseInput(packageSchema, {
        ...emptyPackage,
        ...input,
        items: packageItemValues(items),
      })
      const { id } = unwrap(await savePackage(context.db, values))
      return writtenPackage(context, id)
    },
  }),
  defineWriteTool({
    name: 'update_package',
    title: 'Update a package',
    description:
      'Changes the fields sent and keeps the rest, and the public calculator shows the change at once. IDs come from list_packages. items replaces the whole list, so read get_package first and send every service to keep, with its optionIds.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CHANGE,
    inputSchema: z.strictObject({
      id: idInput('The package ID.'),
      name: z.string().optional(),
      ...packageFields,
      items: packageItemsInput.optional(),
    }),
    run: async (context, { id, items, ...input }) => {
      const current = toPackageFormValues(await findPackage(context, id))
      const values = parseInput(packageSchema, {
        ...current,
        ...input,
        ...(items && { items: packageItemValues(items) }),
      })
      unwrap(await savePackage(context.db, values))
      return writtenPackage(context, id)
    },
  }),
  defineWriteTool({
    name: 'set_package_active',
    title: 'Archive or restore a package',
    description:
      'Archives a package, which removes it from the calculator at once, or restores it. IDs come from list_packages.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CHANGE,
    inputSchema: activeInput('The package ID.'),
    run: async (context, input) => {
      if (!(await setPackageActive(context.db, input.id, input.active))) {
        throw new ToolError('Package not found.')
      }
      return writtenPackage(context, input.id)
    },
  }),
  defineWriteTool({
    name: 'reorder_packages',
    title: 'Reorder packages',
    description:
      'Changes the calculator order of packages. Send the IDs of the packages to move among their own positions, in the new order. Packages left out stay where they are. IDs come from list_packages.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CHANGE,
    inputSchema: orderInput('Package'),
    run: async ({ db, urls }, input) => {
      const { ids } = parseInput(reorderSchema, input)
      unwrap(await reorderPackages(db, ids))
      return {
        target: ids.join(','),
        result: {
          packages: (await listPackages(db, 'all')).map((p) => ({
            id: p.id,
            name: p.name,
            active: p.active,
            adminUrl: urls.page('packages'),
          })),
        },
      }
    },
  }),
  defineWriteTool({
    name: 'save_package_categories',
    title: 'Save package categories',
    description:
      'Replaces the whole list of package categories. Include every category to keep, with its id from list_packages. An entry without an id is added. A category left out is removed, which is refused while it still has packages. The order sent is the order shown.',
    needs: { all: [['catalogue', 'write']] },
    annotations: { ...CHANGE, idempotentHint: false },
    inputSchema: categoryListInput,
    run: async ({ db, urls }, input) => {
      const { categories } = parseInput(categoriesSchema, input)
      const before = await listPackageCategories(db)
      unwrap(await savePackageCategories(db, categories))
      const after = await listPackageCategories(db)
      return {
        target: categoryTarget(before, after),
        result: { categories: categoryRows(after, urls.page('packages')) },
      }
    },
  }),
  defineWriteTool({
    name: 'import_catalog',
    title: 'Import a catalogue',
    description:
      'Adds many categories, services and packages at once, matched by name. A service or package whose name exists is skipped and not changed. Runs as a dry run unless dryRun is false, so run it once to check the report first. Prices are in the business currency.',
    needs: { all: [['catalogue', 'write']] },
    annotations: CREATE_ONCE,
    inputSchema: importInput,
    run: (context, { dryRun = true, ...catalog }) =>
      importResult(context, catalog, dryRun),
  }),
]
