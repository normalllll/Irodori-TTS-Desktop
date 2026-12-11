import { Field } from '@base-ui/react/field'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from './cn'

interface FieldProps {
  /** Visible name; without it, pass `aria-label`. */
  label?: ReactNode
  /** Marks the field invalid and is shown under it. */
  error?: ReactNode
  hint?: ReactNode
  /** Classes of the wrapper. */
  className?: string
  /** Classes of the input or textarea itself. */
  inputClassName?: string
}

const CONTROL =
  'w-full min-w-0 border-0 bg-field text-[13.5px] font-medium text-fg placeholder:text-faint ' +
  'disabled:opacity-50 data-invalid:shadow-[inset_0_0_0_1.5px_var(--danger-fg)]'

function FieldFrame({
  label,
  error,
  hint,
  className,
  children,
}: Omit<FieldProps, 'inputClassName'> & { children: ReactNode }) {
  return (
    <Field.Root invalid={Boolean(error)} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {label && <Field.Label className="text-[13px] font-extrabold">{label}</Field.Label>}
      {children}
      {hint && <Field.Description className="m-0 text-xs text-muted">{hint}</Field.Description>}
      {error && (
        <Field.Error match className="text-xs break-words text-danger-text">
          {error}
        </Field.Error>
      )}
    </Field.Root>
  )
}

export type TextFieldProps = FieldProps & Omit<ComponentProps<'input'>, 'className'>

export function TextField({
  label,
  error,
  hint,
  className,
  inputClassName,
  ...input
}: TextFieldProps) {
  return (
    <FieldFrame label={label} error={error} hint={hint} className={className}>
      <Field.Control
        render={<input {...input} />}
        className={cn(CONTROL, 'h-[38px] rounded-control px-3', inputClassName)}
      />
    </FieldFrame>
  )
}

export type TextAreaFieldProps = FieldProps & Omit<ComponentProps<'textarea'>, 'className'>

export function TextAreaField({
  label,
  error,
  hint,
  className,
  inputClassName,
  rows = 3,
  ...textarea
}: TextAreaFieldProps) {
  return (
    <FieldFrame label={label} error={error} hint={hint} className={className}>
      <Field.Control
        render={<textarea rows={rows} {...textarea} />}
        className={cn(CONTROL, 'resize-none rounded-card p-3 leading-relaxed', inputClassName)}
      />
    </FieldFrame>
  )
}
