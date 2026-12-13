import { Camera16Regular } from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import type { AvatarSource } from './avatar'
import { ModelAvatar } from './ModelAvatar'

/** The avatar beside a model's name in its header; clicking it changes the picture. */
export function HeaderAvatar({
  source,
  muted,
  onChange,
}: {
  source: AvatarSource
  muted?: boolean
  onChange: () => void
}) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={onChange}
      aria-label={t('page_models.avatar_button', { name: source.name })}
      title={t('page_models.avatar_change')}
      className="group relative shrink-0 rounded-pill border-0 bg-transparent p-0"
    >
      <ModelAvatar source={source} size={42} muted={muted && !source.version} />
      <span
        aria-hidden
        className="absolute -right-1 -bottom-1 flex size-[19px] items-center justify-center rounded-pill border-2 border-solid border-surface bg-fill-strong text-muted transition-colors group-hover:bg-accent group-hover:text-white"
      >
        <Camera16Regular className="size-3" />
      </span>
    </button>
  )
}
