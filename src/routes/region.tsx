import { useState } from 'react'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { Loader2, MapPin, Recycle, Search, ShieldAlert, BookOpen, Map as MapIcon, Sprout } from 'lucide-react'

import { PageBanner, SectionCard } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { searchLocation, type Place } from '@/lib/inat'
import { findGuide } from '@/lib/plants'
import { loadRegion, type RegionPlant, type RegionResult } from '@/lib/region'

export const Route = createFileRoute('/region')({
  head: () => ({ meta: [{ title: 'Plants by State · GlowBots' }] }),
  component: RegionPage,
})

function PlantRow({ p }: { p: RegionPlant }) {
  const navigate = useNavigate()
  const guide = findGuide(p.name)
  const toMap = () => {
    try {
      window.sessionStorage.setItem('glowbots:map-prefill', p.name)
    } catch {
      /* ignore */
    }
    navigate({ to: '/maps', search: {} })
  }
  return (
    <li className="flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {p.photo ? (
          <img src={p.photo} alt="" loading="lazy" className="size-14 shrink-0 rounded-lg object-cover" />
        ) : (
          <div className="grid size-14 shrink-0 place-items-center rounded-lg bg-muted"><Sprout className="size-5" /></div>
        )}
        <div className="min-w-0">
          <p className="font-semibold">{p.common ?? p.name}</p>
          <p className="text-xs italic text-muted-foreground">{p.name}</p>
          <p className="text-xs text-muted-foreground">{p.records.toLocaleString()} research-grade records · {p.note}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {guide ? (
          <Button asChild size="sm" variant="outline">
            <Link to="/disposal" search={{ species: guide.slug }}><Recycle /> Disposal</Link>
          </Button>
        ) : (
          <span className="self-center rounded bg-muted px-2 py-1 text-muted-foreground">No disposal guide yet</span>
        )}
        <Button type="button" size="sm" variant="outline" onClick={toMap}><MapIcon /> Map</Button>
        <Button asChild size="sm" variant="outline">
          <Link to="/research" search={{ q: p.name }}><BookOpen /> Research</Link>
        </Button>
      </div>
    </li>
  )
}

function List({ title, empty, items, tone }: { title: string; empty: string; items: RegionPlant[]; tone?: 'danger' | 'warn' }) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, 25)
  return (
    <SectionCard icon={ShieldAlert} title={`${title} (${items.length})`} tone={tone}>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <>
          <ul className="grid gap-2">{shown.map((p) => <PlantRow key={p.id} p={p} />)}</ul>
          {items.length > 25 && (
            <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show all ${items.length}`}
            </Button>
          )}
        </>
      )}
    </SectionCard>
  )
}

function RegionPage() {
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [data, setData] = useState<RegionResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const pick = async (p: Place) => {
    setPlaces([])
    setLoading(true)
    setError('')
    setData(null)
    try {
      setData(await loadRegion(p.id, p.displayName))
    } catch (e: any) {
      setError(e?.message ? `iNaturalist did not respond (${e.message}). Try again.` : 'iNaturalist did not respond. Try again.')
    } finally {
      setLoading(false)
    }
  }

  const search = async () => {
    const q = query.trim()
    if (!q) return setError('Enter a state or province.')
    setLoading(true)
    setError('')
    setData(null)
    try {
      const found = await searchLocation(q)
      if (!found.length) {
        setError(`No place found for “${q}”.`)
        setLoading(false)
        return
      }
      if (found.length === 1) return pick(found[0])
      setPlaces(found.slice(0, 8))
      setLoading(false)
    } catch (e: any) {
      setError(e?.message || 'Search failed. Try again.')
      setLoading(false)
    }
  }

  return (
    <div className="pb-14">
      <PageBanner
        icon={<MapPin className="size-10" />}
        title="Plants by State"
        subtitle="Enter a state to see its recorded invasive and threatened plants, then open disposal, map or research."
      />
      <div className="mx-auto mt-6 grid max-w-content gap-5 px-4">
        <SectionCard icon={Search} title="Choose a state or province">
          <form onSubmit={(e) => { e.preventDefault(); search() }} className="flex flex-col gap-2 sm:flex-row">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Ohio" aria-label="State" className="text-base" />
            <Button type="submit" disabled={loading}>{loading && <Loader2 className="animate-spin" />} Show plants</Button>
          </form>
          {places.length > 0 && (
            <ul className="mt-3 grid gap-1">
              {places.map((p) => (
                <li key={p.id}><Button type="button" variant="ghost" size="sm" onClick={() => pick(p)}>{p.displayName}</Button></li>
              ))}
            </ul>
          )}
          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        </SectionCard>

        {data && (
          <>
            <p className="text-sm font-semibold">Results for {data.placeName}</p>
            <List title="Invasive plants" tone="danger" items={data.invasive}
              empty="No plants in iNaturalist's data are labeled invasive here. That does not mean none exist." />
            <List title="Threatened & endangered plants" tone="warn" items={data.threatened}
              empty="iNaturalist has no research-grade records of threatened plants here." />
            <List title="Other introduced plants" items={data.introduced}
              empty="No other introduced plants recorded." />
            <p className="text-xs text-muted-foreground">
              Data: iNaturalist research-grade records (wild, not cultivated) up to 200 species per list. These lists show what people have
              recorded, not a complete inventory{data.checkedChecklists ? '' : '; the invasive checklist lookup did not respond, so only our own confirmed-invasive list was used'}.
              “Invasive” means iNaturalist’s place checklist says so or the plant is on this app’s confirmed list; official state invasive-species lists
              may differ. Threatened plants are protected in many places, so do not dig up or remove them.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
