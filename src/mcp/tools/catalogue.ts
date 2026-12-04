import { z } from 'zod'
import type { Db } from '#/db'
import {
  packageSelections,
  PRICING_ERROR_MESSAGES,
  priceSelections,
} from '#/lib/calculator'
import { bpsToPercent } from '#/lib/decimal'
import { matchesQuery, paginate } from '#/lib/list-filters'
import { DEFAULT_CURRENCY } from '#/lib/settings'
import { loadCalculatorCatalog } from '#/server/calculator'
import {
  listPackageCategories,
  listPackages,
  type PackageRow,
} from '#/server/packages'
import {
  listCategories,
  listServices,
  type ServiceRow,
} from '#/server/services'
import { byId, idInput, pageShape, queryInput } from '../inputs'
import { breakdownResult } from '../pricing-results'
import { money, READ_ONLY, ToolError, type AdminUrls } from '../results'
import { defineTool } from '../tool'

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
      return {
        service: {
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
        },
      }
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
      return {
        package: {
          ...packageSummary(found, urls),
          description: found.description,
          items: found.items.map((item) => ({
            serviceId: item.serviceId,
            serviceName: item.serviceName,
            quantity: item.quantity,
            optionIds: item.optionIds,
          })),
        },
      }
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
    run: async ({ db, urls, fetcher }, input) => {
      if (input.packageId && input.selections) {
        throw new ToolError('Send selections or a packageId, not both.')
      }
      const catalog = await loadCalculatorCatalog(db, fetcher)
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
]
