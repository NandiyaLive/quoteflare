import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Button } from '@/components/ui/button'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import {
  API_AREAS,
  API_LEVELS,
  noPermissions,
  readAllButSettings,
  type ApiPermissions,
} from '#/lib/api-keys'
import { areaDetails, levelLabels } from './api-key-areas'

const presets = [
  { label: 'No access', value: noPermissions },
  { label: 'Read all but settings', value: readAllButSettings },
]

const matches = (a: ApiPermissions, b: ApiPermissions) =>
  API_AREAS.every((area) => a[area] === b[area])

export function ApiKeyPermissions({
  value,
  onChange,
}: {
  value: ApiPermissions
  onChange: (next: ApiPermissions) => void
}) {
  return (
    <FieldSet className="gap-2">
      <FieldLegend className="sr-only">Permissions</FieldLegend>
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden className="mr-auto font-medium">
          Permissions
        </span>
        {presets.map((preset) => {
          const active = matches(value, preset.value)
          return (
            <Button
              key={preset.label}
              type="button"
              size="sm"
              variant={active ? 'secondary' : 'outline'}
              aria-pressed={active}
              onClick={() => onChange({ ...preset.value })}
            >
              {preset.label}
            </Button>
          )
        })}
      </div>
      <div className="divide-y rounded-lg border">
        {API_AREAS.map((area) => {
          const { label, help } = areaDetails[area]
          const helpId = `api-key-${area}-help`
          return (
            <div
              key={area}
              className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">{label}</span>
                <span id={helpId} className="text-xs text-muted-foreground">
                  {help}
                </span>
              </div>
              <RadioGroup
                aria-label={label}
                aria-describedby={helpId}
                className="grid shrink-0 grid-cols-3 gap-0.5 rounded-lg bg-muted p-0.5 sm:w-52"
                value={value[area]}
                onValueChange={(level) => onChange({ ...value, [area]: level })}
              >
                {API_LEVELS.map((level) => (
                  <Radio.Root
                    key={level}
                    value={level}
                    className="flex h-7 cursor-pointer items-center justify-center rounded-md border border-transparent text-sm text-muted-foreground outline-none select-none hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-background data-checked:font-medium data-checked:text-foreground data-checked:shadow-sm dark:data-checked:border-input dark:data-checked:bg-input/30"
                  >
                    {levelLabels[level]}
                  </Radio.Root>
                ))}
              </RadioGroup>
            </div>
          )
        })}
      </div>
    </FieldSet>
  )
}
