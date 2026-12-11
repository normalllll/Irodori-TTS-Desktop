import { WeatherMoon16Regular, WeatherSunny16Regular } from '@fluentui/react-icons'
import { useSyncExternalStore, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import { switchTheme } from '@/theme/switchTheme'

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}

const appliedTheme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

/** The theme on screen, whether chosen or taken from the system. */
export function useAppliedTheme() {
  return useSyncExternalStore(subscribe, appliedTheme)
}

/** Switches between the light and the dark theme: a moon in the light one, a sun in the dark. */
export function ThemeToggle() {
  const { t } = useTranslation()
  const theme = useAppliedTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  const label = t(next === 'dark' ? 'app_shell.theme_to_dark' : 'app_shell.theme_to_light')
  const Icon = theme === 'dark' ? WeatherSunny16Regular : WeatherMoon16Regular

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    switchTheme(next, { x: box.left + box.width / 2, y: box.top + box.height / 2 })
  }

  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        // Like the window buttons, a click leaves the focus where it was.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
        className="flex size-[30px] shrink-0 items-center justify-center rounded-pill border-0 bg-surface p-0 text-[16px] text-fg-4 enabled:hover:shade hover:text-fg"
      >
        <Icon aria-hidden />
      </button>
    </Tooltip>
  )
}
