import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/components/ui/combobox'

const ACTION_VALUE = 'search-select-action'

export type SearchSelectOption = {
  value: string
  label: string
  disabled?: boolean
}

/** Pass `value={null}` for an action picker that clears after each choice. */
export function SearchSelect({
  id,
  value,
  options,
  placeholder,
  emptyText = 'No results.',
  disabled,
  invalid,
  className,
  contentClassName,
  onValueChange,
  action,
  ...aria
}: {
  id?: string
  value: string | null
  options: SearchSelectOption[]
  placeholder: string
  emptyText?: string
  disabled?: boolean
  invalid?: boolean
  className?: string
  contentClassName?: string
  onValueChange: (value: string) => void
  /** A first item that runs `onSelect` and stays listed while searching. */
  action?: { label: string; onSelect: () => void }
  'aria-label'?: string
}) {
  const selected = options.find((o) => o.value === value) ?? null
  const { contains } = ComboboxPrimitive.useFilter()
  const items = action
    ? [{ value: ACTION_VALUE, label: action.label }, ...options]
    : options
  return (
    <Combobox
      items={items}
      value={selected}
      onValueChange={(option) => {
        if (!option) return
        if (option.value === ACTION_VALUE) action?.onSelect()
        else onValueChange(option.value)
      }}
      filter={(option: SearchSelectOption, query: string) =>
        option.value === ACTION_VALUE || contains(option, query, (o) => o.label)
      }
      disabled={disabled}
    >
      <ComboboxInput
        id={id}
        className={className}
        placeholder={placeholder}
        aria-invalid={invalid}
        {...aria}
      />
      <ComboboxContent className={contentClassName}>
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(option: SearchSelectOption) => (
            <ComboboxItem
              key={option.value}
              value={option}
              disabled={option.disabled}
            >
              {option.label}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
