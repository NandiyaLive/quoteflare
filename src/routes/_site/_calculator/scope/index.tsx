import { createFileRoute } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import type { CalculatorCatalog, CalculatorService } from '#/lib/calculator'
import { useCalculator } from '../-components/calculator-context'
import { ALL_CATEGORIES, CategoryFilter } from '../-components/category-filter'
import { ServiceCard } from '../-components/service-card'
import { stepTitle } from '../-components/step-title'

export const Route = createFileRoute('/_site/_calculator/scope/')({
  head: ({ matches }) => ({
    meta: [{ title: stepTitle(matches, 'Choose services') }],
  }),
  component: ScopeStep,
})

type Section = { id: string; name: string; services: CalculatorService[] }

function groupByCategory(catalog: CalculatorCatalog): Section[] {
  const sections = catalog.categories.map((c) => ({
    ...c,
    services: catalog.services.filter((s) => s.categoryId === c.id),
  }))
  const loose = catalog.services.filter(
    (s) => !catalog.categories.some((c) => c.id === s.categoryId),
  )
  if (loose.length > 0) {
    sections.push({
      id: 'other',
      name: sections.length > 0 ? 'Other' : 'Services',
      services: loose,
    })
  }
  return sections.filter((s) => s.services.length > 0)
}

function ScopeStep() {
  const { catalog, state, evaluation, toggle, change } = useCalculator()
  const [category, setCategory] = useState(ALL_CATEGORIES)
  const [selectedOnly, setSelectedOnly] = useState(false)
  const sections = useMemo(() => groupByCategory(catalog), [catalog])
  const names = useMemo(
    () => new Map(catalog.services.map((s) => [s.id, s.name])),
    [catalog],
  )

  if (sections.length === 0) {
    return (
      <p className="text-muted-foreground">
        No services are available right now.
      </p>
    )
  }

  const selectedCount = catalog.services.filter((s) => state[s.id]).length
  const inCategory =
    category === ALL_CATEGORIES
      ? sections
      : sections.filter((s) => s.id === category)
  const shown = selectedOnly
    ? inCategory
        .map((s) => ({
          ...s,
          services: s.services.filter((service) => state[service.id]),
        }))
        .filter((s) => s.services.length > 0)
    : inCategory

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ButtonGroup aria-label="Services to show">
          <Button
            variant={selectedOnly ? 'outline' : 'default'}
            aria-pressed={!selectedOnly}
            onClick={() => setSelectedOnly(false)}
          >
            All
          </Button>
          <Button
            variant={selectedOnly ? 'default' : 'outline'}
            aria-pressed={selectedOnly}
            onClick={() => {
              setSelectedOnly(true)
              // Selected lists every chosen service until a category narrows it.
              setCategory(ALL_CATEGORIES)
            }}
          >
            Selected ({selectedCount})
          </Button>
        </ButtonGroup>
        <CategoryFilter
          sections={sections}
          value={category}
          onChange={setCategory}
          label="Filter services by category"
        />
      </div>

      {shown.length === 0 && (
        <p className="text-muted-foreground">
          {category === ALL_CATEGORIES
            ? 'Nothing selected yet.'
            : 'Nothing selected in this category.'}
        </p>
      )}

      {shown.map((section) => (
        <section key={section.id} className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{section.name}</h2>
          {section.services.map((service) => (
            <ServiceCard
              key={service.id}
              service={service}
              choice={state[service.id]}
              problems={evaluation.problems[service.id] ?? []}
              requiredBy={catalog.services
                .filter((s) => state[s.id] && s.requires.includes(service.id))
                .map((s) => s.name)}
              requires={service.requires.map((id) => names.get(id) ?? '')}
              onToggle={(checked) => toggle(service.id, checked)}
              onChange={(patch) => change(service.id, patch)}
            />
          ))}
        </section>
      ))}
    </div>
  )
}
