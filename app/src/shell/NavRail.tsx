import {
  DeviceEq24Filled,
  DeviceEq24Regular,
  Home24Filled,
  Home24Regular,
  Person24Filled,
  Person24Regular,
  Settings24Filled,
  Settings24Regular,
  type FluentIcon,
} from '@fluentui/react-icons'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useResources } from '@/api/resources'
import { Logo } from './Logo'

interface Destination {
  to: '/start' | '/generate' | '/models' | '/settings'
  label: string
  icon: FluentIcon
  activeIcon: FluentIcon
}

const PRIMARY: Destination[] = [
  { to: '/start', label: 'app_shell.nav_start', icon: Home24Regular, activeIcon: Home24Filled },
  {
    to: '/generate',
    label: 'app_shell.nav_generate',
    icon: DeviceEq24Regular,
    activeIcon: DeviceEq24Filled,
  },
  {
    to: '/models',
    label: 'app_shell.nav_models',
    icon: Person24Regular,
    activeIcon: Person24Filled,
  },
]

const SETTINGS: Destination = {
  to: '/settings',
  label: 'app_shell.nav_settings',
  icon: Settings24Regular,
  activeIcon: Settings24Filled,
}

function NavItem({
  to,
  label,
  icon: Icon,
  activeIcon: ActiveIcon,
  badge,
}: Destination & { badge?: string }) {
  const { t } = useTranslation()
  return (
    <Link
      to={to}
      className="flex w-16 flex-col items-center gap-1 rounded-rail py-2 text-center text-[11px] leading-tight font-bold no-underline"
      activeProps={{ className: 'text-accent-text hover:text-accent-text' }}
      inactiveProps={{ className: 'text-muted hover:text-fg' }}
    >
      {({ isActive }) => (
        <>
          <span
            className={
              isActive
                ? 'relative flex h-[30px] w-11 items-center justify-center rounded-control bg-accent text-white'
                : 'relative flex h-[30px] w-11 items-center justify-center'
            }
          >
            {isActive ? (
              <ActiveIcon className="text-xl" aria-hidden />
            ) : (
              <Icon className="text-[22px]" aria-hidden />
            )}
            {badge && (
              <span
                role="img"
                aria-label={badge}
                className="absolute -top-0.5 right-1 size-2.5 rounded-pill border-2 border-surface bg-pink-strong"
              />
            )}
          </span>
          {t(label)}
        </>
      )}
    </Link>
  )
}

export function NavRail() {
  const { t } = useTranslation()
  const resources = useResources().data
  // The start page lists what is still needed before anything can be generated.
  const incomplete = resources !== undefined && !resources.speech_ready
  return (
    <nav
      aria-label={t('app_shell.nav_label')}
      className="flex w-[84px] shrink-0 flex-col items-center gap-1.5 border-r border-border bg-surface py-4"
    >
      <div className="mb-3">
        <Logo />
      </div>
      {PRIMARY.map((destination) => (
        <NavItem
          key={destination.to}
          {...destination}
          badge={
            incomplete && destination.to === '/start' ? t('app_shell.nav_start_badge') : undefined
          }
        />
      ))}
      <div className="flex-1" />
      <NavItem {...SETTINGS} />
    </nav>
  )
}
