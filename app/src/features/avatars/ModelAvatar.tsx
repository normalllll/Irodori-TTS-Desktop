import { useQuery, useQueryClient } from '@tanstack/react-query'
import { cn } from '@/components/ui/cn'
import { avatarColour, avatarQuery, initial, type AvatarSource } from './avatar'

/**
 * A model's round avatar: its picture, or the first letter of its name on one solid colour.
 * `muted` draws the letter on grey, for an imported model without a picture.
 */
export function ModelAvatar({
  source,
  size = 36,
  muted,
  className,
}: {
  source: AvatarSource
  size?: number
  muted?: boolean
  className?: string
}) {
  const client = useQueryClient()
  const { data: url } = useQuery(avatarQuery(client, source.owner, source.version))
  const shown = source.version ? url : undefined
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-pill font-display leading-none font-extrabold',
        shown ? 'bg-fill' : muted ? 'bg-border-dashed text-fg' : 'text-white',
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.39)),
        background: shown || muted ? undefined : avatarColour(source.colourKey),
      }}
    >
      {shown ? (
        <img src={shown} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        initial(source.name)
      )}
    </span>
  )
}
