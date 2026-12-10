import { Button as BaseButton } from '@base-ui/react/button'
import { cn } from './cn'

const VARIANTS = {
  default: 'bg-fill-strong text-fg',
  primary: 'bg-accent text-white',
  ghost: 'bg-transparent text-muted hover:text-fg',
  danger: 'bg-surface text-danger-text',
  /** The confirming button of a destructive action, on a surface. */
  destructive: 'bg-danger-bg text-danger-strong',
}

const SIZES = {
  xs: 'h-[26px] px-3 rounded-control-sm text-xs',
  sm: 'h-7 px-3 rounded-[8px] text-xs',
  md: 'h-8 px-3 rounded-control-sm text-[12.5px]',
  pill: 'h-[34px] px-3.5 rounded-pill text-[13px]',
  icon: 'size-[30px] justify-center rounded-control-sm',
}

export type ButtonProps = Omit<BaseButton.Props, 'className'> & {
  variant?: keyof typeof VARIANTS
  size?: keyof typeof SIZES
  className?: string
}

export function Button({ variant = 'default', size = 'md', className, ...props }: ButtonProps) {
  return (
    <BaseButton
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 border-0 font-bold whitespace-nowrap',
        'transition-[filter,color] enabled:hover:brightness-95 disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  )
}
