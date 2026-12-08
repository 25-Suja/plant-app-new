import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  BookOpen,
  Camera,
  Home,
  Info,
  Leaf,
  Map,
  MapPin,
  Menu,
  Recycle,
  X,
} from 'lucide-react'

import { cn } from '@/lib/utils'

export function Logo({ size = 48, className }: { size?: number; className?: string }) {
  // Drop the team logo at public/glowbots-logo.png to replace the emblem.
  const [failed, setFailed] = useState(false)
  if (!failed) {
    return (
      <img
        src="/glowbots-logo.png"
        alt="Avonwood GlowBots logo"
        width={size}
        height={size}
        onError={() => setFailed(true)}
        className={cn('rounded-full object-cover shrink-0', className)}
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      role="img"
      aria-label="Avonwood GlowBots logo"
      className={cn(
        'grid place-items-center rounded-full bg-gradient-to-br from-[#8ecf70] via-leaf to-forest text-white shrink-0 ring-2 ring-white/60',
        className,
      )}
      style={{ width: size, height: size }}
    >
      <Leaf style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={2.2} />
    </span>
  )
}

const NAV = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/scan', label: 'Scan a Plant', icon: Camera },
  { to: '/disposal', label: 'Disposal', icon: Recycle },
  { to: '/maps', label: 'Maps', icon: Map },
  { to: '/region', label: 'Plant Atlas', icon: MapPin },
  { to: '/research', label: 'Research', icon: BookOpen },
  { to: '/about', label: 'About Us', icon: Info },
] as const

function NavRibbon() {
  const [open, setOpen] = useState(false)
  return (
    <header className="sticky top-0 z-40 bg-forest text-white shadow-md">
      <div className="mx-auto flex max-w-content items-center justify-between gap-4 px-5 py-2.5">
        <Link to="/" className="flex items-center gap-2.5">
          <Logo size={34} />
          <span className="font-display text-xl font-bold tracking-tight">GlowBots</span>
        </Link>
        <nav className="hidden md:flex items-center gap-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: to === '/' }}
              className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium text-white/85 transition hover:bg-white/10 hover:text-white data-[status=active]:bg-white data-[status=active]:text-forest"
            >
              <Icon className="size-4" />
              {label}
            </Link>
          ))}
        </nav>
        <button
          className="md:hidden rounded-full p-2 hover:bg-white/10"
          onClick={() => setOpen((o) => !o)}
          aria-label="Toggle menu"
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>
      {open && (
        <nav className="md:hidden grid gap-1 border-t border-white/10 px-4 py-3">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              onClick={() => setOpen(false)}
              activeOptions={{ exact: to === '/' }}
              className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-white/90 data-[status=active]:bg-white data-[status=active]:text-forest"
            >
              <Icon className="size-4" />
              {label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  )
}

const BUBBLE: React.CSSProperties = {
  fontFamily: "ui-rounded, 'SF Pro Rounded', 'Arial Rounded MT Bold', 'Nunito', 'Trebuchet MS', system-ui, sans-serif",
  fontWeight: 900,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: '#5cc0ff',
  WebkitTextStroke: '7px #0b5fb3',
  paintOrder: 'stroke fill',
  // Soft highlight and drop shadow give the puffy "bubble" look; also works where text-stroke is unsupported.
  textShadow: '0 3px 0 #0b5fb3, 0 6px 0 #0a4f96, 0 10px 14px rgba(8, 60, 120, 0.35), -1px -1px 0 #0b5fb3, 1px -1px 0 #0b5fb3',
}

function Splash({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2600)
    return () => clearTimeout(t)
  }, [onDone])
  return (
    <button
      type="button"
      aria-label="Continue to GlowBots"
      onClick={onDone}
      className="splash-in fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center gap-8 bg-gradient-to-b from-white via-[#f3f8ef] to-[#e3efdc] px-6"
    >
      <Logo size={170} className="shadow-xl" />
      <span className="text-center text-4xl leading-tight sm:text-6xl" style={BUBBLE}>
        Protecting Forests
      </span>
    </button>
  )
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [splash, setSplash] = useState(true)
  if (splash) return <Splash onDone={() => setSplash(false)} />
  return (
    <div className="min-h-screen flex flex-col">
      <NavRibbon />
      <main className="flex-1">{children}</main>
      <footer className="border-t bg-white/60 py-6 text-center text-xs text-muted-foreground">
        Built by the Avonwood GlowBots · FIRST LEGO League · Avon, CT — Learn. Identify. Restore.
      </footer>
    </div>
  )
}

export function PageBanner({
  title,
  subtitle,
  icon,
}: {
  title: string
  subtitle: string
  icon?: React.ReactNode
}) {
  return (
    <section className="relative overflow-hidden rounded-b-[28px] bg-gradient-to-br from-forest to-leaf px-6 py-10 text-center text-white">
      <div className="pointer-events-none absolute -right-16 -top-16 size-64 rounded-full bg-white/5" />
      <div className="pointer-events-none absolute -left-10 bottom-0 size-40 rounded-full bg-white/5" />
      <div className="relative mx-auto flex max-w-3xl flex-col items-center gap-2">
        {icon}
        <h1 className="font-display text-3xl md:text-4xl font-bold">{title}</h1>
        <p className="text-moss">{subtitle}</p>
      </div>
    </section>
  )
}

export function SectionCard({
  icon: Icon,
  title,
  children,
  className,
  tone = 'leaf',
}: {
  icon?: React.ComponentType<{ className?: string }>
  title: string
  children: React.ReactNode
  className?: string
  tone?: 'leaf' | 'danger' | 'warn'
}) {
  return (
    <section className={cn('rounded-[20px] bg-white p-5 shadow-[0_4px_14px_rgba(0,0,0,0.08)]', className)}>
      <div className="mb-3 flex items-center gap-2.5">
        {Icon && (
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-full text-white',
              tone === 'leaf' && 'bg-leaf',
              tone === 'danger' && 'bg-danger',
              tone === 'warn' && 'bg-warn',
            )}
          >
            <Icon className="size-[18px]" />
          </span>
        )}
        <h2 className="font-display text-lg font-bold text-forest">{title}</h2>
      </div>
      <div className="border-t border-border pt-3">{children}</div>
    </section>
  )
}
