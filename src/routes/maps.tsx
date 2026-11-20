import 'mapbox-gl/dist/mapbox-gl.css'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { BookOpen, Globe, Loader2, Palette, Search } from 'lucide-react'

import { PageBanner, SectionCard } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { buildWorldMap, type MapStatus, type WorldMapResult } from '@/lib/inat'
import { getMapboxToken } from '@/lib/mapbox.functions'
import { buildProvinceIndex, matchProvince, type ProvinceCollection, type ProvinceIndex } from '@/lib/provinces'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/maps')({
  head: () => ({ meta: [{ title: 'World Distribution Map · GlowBots' }] }),
  component: MapsPage,
})

const STATUS_COLORS: Record<MapStatus, string> = {
  native: '#16803c',
  introduced: '#f2a100',
  invasive: '#e6003d',
  unknown: '#8a8a8a',
}

const LEGEND: { status: MapStatus; name: string; description: string }[] = [
  { status: 'native', name: 'Green · Native', description: 'iNaturalist lists it as native or endemic here.' },
  { status: 'introduced', name: 'Orange · Introduced', description: 'Introduced or naturalized here.' },
  { status: 'invasive', name: 'Red · Invasive', description: 'Recorded as invasive here, or introduced and on the GlowBots confirmed-invasive list.' },
  { status: 'unknown', name: 'Gray · Other record', description: 'A record exists (for example cultivated or vagrant) but it is not native/introduced/invasive.' },
]

const QUICK_PICKS = ['Japanese barberry', 'Lantana camara', 'Japanese knotweed', 'Kudzu']

const NO_FILL = 'rgba(0,0,0,0)'

function MapsPage() {
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'muted' | 'ok' | 'warn' | 'danger' }>({
    text: 'The whole world is shown. Search for a plant to color the places where iNaturalist records its status.',
    tone: 'muted',
  })
  const [result, setResult] = useState<WorldMapResult | null>(null)
  const [info, setInfo] = useState<string>('')
  const [mapState, setMapState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [mapError, setMapError] = useState('')
  const [provReady, setProvReady] = useState(false)

  // Pre-fill from the Research page.
  useEffect(() => {
    try {
      const pre = window.sessionStorage.getItem('glowbots:map-prefill')
      if (pre) {
        window.sessionStorage.removeItem('glowbots:map-prefill')
        setQuery(pre)
        run(pre)
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<any>(null)
  const readyRef = useRef(false)
  const resultRef = useRef<WorldMapResult | null>(null)
  const provRef = useRef<{ index: ProvinceIndex; data: ProvinceCollection } | null>(null)
  const placedRef = useRef<Map<string, { status: MapStatus; raw: string }>>(new Map())

  // Create the Mapbox map once, in the browser only.
  useEffect(() => {
    let cancelled = false
    let map: any
    ;(async () => {
      try {
        try {
          const res = await fetch('/data/provinces.json')
          if (res.ok) {
            const data = (await res.json()) as ProvinceCollection
            provRef.current = { data, index: buildProvinceIndex(data) }
            if (!cancelled) setProvReady(true)
          }
        } catch {
          /* the map still works with country colors */
        }
        const { token, problem } = await getMapboxToken()
        if (!token) throw new Error(problem || 'Mapbox token missing.')
        const mod: any = await import('mapbox-gl')
        const mapboxgl = mod.default ?? mod
        if (cancelled || !container.current) return
        mapboxgl.accessToken = token
        const narrow = window.innerWidth < 640
        map = new mapboxgl.Map({
          container: container.current,
          style: 'mapbox://styles/mapbox/light-v11',
          center: [10, 22],
          zoom: narrow ? 0.6 : 1.3,
          minZoom: 0.3,
          projection: 'mercator',
          dragRotate: false,
          attributionControl: true,
        })
        mapRef.current = map
        map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right')
        map.touchZoomRotate.disableRotation()

        map.on('load', () => {
          const firstSymbol = map.getStyle().layers?.find((l: any) => l.type === 'symbol')?.id
          map.addSource('countries', { type: 'vector', url: 'mapbox://mapbox.country-boundaries-v1' })
          map.addLayer(
            {
              id: 'country-fill',
              type: 'fill',
              source: 'countries',
              'source-layer': 'country_boundaries',
              filter: ['any', ['==', 'all', ['get', 'worldview']], ['in', 'US', ['get', 'worldview']]],
              paint: { 'fill-color': NO_FILL, 'fill-opacity': 0.42 },
            },
            firstSymbol,
          )
          // Every state / province in the world: thin outlines, a faint fill for hit-testing,
          // and a solid fill only for provinces iNaturalist lists a status for.
          map.addSource('provinces', { type: 'geojson', data: provRef.current?.data ?? { type: 'FeatureCollection', features: [] } })
          map.addLayer({ id: 'prov-hit', type: 'fill', source: 'provinces', paint: { 'fill-color': '#000000', 'fill-opacity': 0.001 } }, firstSymbol)
          map.addLayer({ id: 'prov-fill', type: 'fill', source: 'provinces', paint: { 'fill-color': NO_FILL, 'fill-opacity': 0.9 } }, firstSymbol)
          map.addLayer(
            {
              id: 'prov-line',
              type: 'line',
              source: 'provinces',
              paint: { 'line-color': '#5f7161', 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.15, 4, 0.6], 'line-opacity': 0.55 },
            },
            firstSymbol,
          )

          const describe = (e: any) => {
            const hits = map.queryRenderedFeatures(e.point, { layers: ['prov-hit', 'country-fill'] }) as any[]
            const prov = hits.find((h) => h.layer.id === 'prov-hit')
            const ctry = hits.find((h) => h.layer.id === 'country-fill')
            const r = resultRef.current
            const iso = ctry?.properties?.iso_3166_1 ?? prov?.properties?.iso_a2
            const crec = r?.countries.find((c) => c.iso === iso)
            const cname = ctry?.properties?.name_en ?? prov?.properties?.admin ?? iso ?? ''
            if (!prov && !ctry) return setInfo('')
            if (prov) {
              const rec = placedRef.current.get(prov.properties.adm1_code)
              const label = `${prov.properties.name}, ${cname}`
              if (rec) return setInfo(`${label} · ${rec.status === 'unknown' ? rec.raw : rec.status} (state/province record)`)
              if (crec) return setInfo(`${label} · no separate record — country record: ${crec.status === 'unknown' ? crec.raw : crec.status}`)
              return setInfo(`${label} · no status recorded`)
            }
            setInfo(crec ? `${cname} · ${crec.status === 'unknown' ? crec.raw : crec.status}` : `${cname} · no status recorded`)
          }
          map.on('mousemove', describe)
          map.on('click', describe)
          readyRef.current = true
          setMapState('ready')
          if (resultRef.current) paint(resultRef.current)
        })
        map.on('error', (e: any) => {
          const m = String(e?.error?.message ?? '')
          if (!readyRef.current && m) {
            setMapError(m.includes('401') || m.includes('Unauthorized') ? 'Mapbox rejected the token (401). Check MAPBOX_API_KEY.' : m)
            setMapState('error')
          }
        })
      } catch (err: any) {
        if (!cancelled) {
          setMapError(err?.message || 'The map could not start.')
          setMapState('error')
        }
      }
    })()
    return () => {
      cancelled = true
      readyRef.current = false
      map?.remove?.()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function paint(r: WorldMapResult | null) {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const byStatus: Record<MapStatus, string[]> = { native: [], introduced: [], invasive: [], unknown: [] }
    for (const c of r?.countries ?? []) byStatus[c.status].push(c.iso)
    const expr: any[] = ['match', ['get', 'iso_3166_1']]
    ;(['native', 'introduced', 'invasive', 'unknown'] as MapStatus[]).forEach((s) => {
      if (byStatus[s].length) expr.push(byStatus[s], STATUS_COLORS[s])
    })
    map.setPaintProperty('country-fill', 'fill-color', expr.length > 2 ? [...expr, NO_FILL] : NO_FILL)
    const provByStatus: Record<MapStatus, string[]> = { native: [], introduced: [], invasive: [], unknown: [] }
    placedRef.current.forEach((v, id) => provByStatus[v.status].push(id))
    const pexpr: any[] = ['match', ['get', 'adm1_code']]
    ;(['native', 'introduced', 'invasive', 'unknown'] as MapStatus[]).forEach((st) => {
      if (provByStatus[st].length) pexpr.push(provByStatus[st], STATUS_COLORS[st])
    })
    map.setPaintProperty('prov-fill', 'fill-color', pexpr.length > 2 ? [...pexpr, NO_FILL] : NO_FILL)
  }

  // Match iNaturalist state/province records to the worldwide boundaries.
  const placed = useMemo(() => {
    const byId = new Map<string, { status: MapStatus; raw: string; name: string }>()
    const unplaced: string[] = []
    const idx = provRef.current?.index
    if (result && idx) {
      const RANK: Record<MapStatus, number> = { invasive: 3, introduced: 2, native: 1, unknown: 0 }
      for (const rec of result.provinceRecords) {
        const ids = matchProvince(rec.name, rec.iso, idx)
        if (!ids.length) {
          unplaced.push(rec.iso ? `${rec.name}, ${rec.iso}` : rec.name)
          continue
        }
        for (const id of ids) {
          const prev = byId.get(id)
          if (!prev || RANK[rec.status] > RANK[prev.status]) {
            const meta = idx.info.get(id)
            byId.set(id, { status: rec.status, raw: rec.raw, name: meta ? `${meta.name}, ${meta.country}` : rec.name })
          }
        }
      }
    }
    return { byId, unplaced }
  }, [result, provReady])

  useEffect(() => {
    resultRef.current = result
    placedRef.current = placed.byId
    paint(result)
  }, [result, placed])

  const run = async (name: string) => {
    const q = name.trim()
    if (!q) {
      setMessage({ text: 'Enter a plant name to map.', tone: 'danger' })
      return
    }
    setQuery(q)
    setLoading(true)
    setResult(null)
    setInfo('')
    setMessage({ text: 'Loading worldwide distribution…', tone: 'warn' })
    try {
      const r = await buildWorldMap(q, (text) => setMessage({ text, tone: 'warn' }))
      setResult(r)
      setMessage({ text: r.message, tone: 'ok' })
    } catch (err: any) {
      setMessage({ text: err?.message || 'iNaturalist map search failed. Try again.', tone: 'danger' })
    } finally {
      setLoading(false)
    }
  }

  const counts = useMemo(() => {
    const c: Record<MapStatus, number> = { native: 0, introduced: 0, invasive: 0, unknown: 0 }
    for (const x of result?.countries ?? []) c[x.status]++
    placed.byId.forEach((v) => c[v.status]++)
    return c
  }, [result, placed])

  const grouped = useMemo(() => {
    const g: Record<MapStatus, string[]> = { native: [], introduced: [], invasive: [], unknown: [] }
    for (const x of result?.countries ?? []) g[x.status].push(x.name)
    placed.byId.forEach((v) => g[v.status].push(v.name))
    ;(Object.keys(g) as MapStatus[]).forEach((k) => g[k].sort((a, b) => a.localeCompare(b)))
    return g
  }, [result, placed])

  const title = result ? (result.commonName ? `${result.commonName} (${result.scientificName})` : result.scientificName) : ''

  return (
    <div className="pb-14">
      <PageBanner
        icon={<Globe className="size-10" />}
        title="World Distribution Map"
        subtitle="Every country divided into states and provinces, colored only from iNaturalist records."
      />
      <div className="mx-auto mt-6 grid max-w-content gap-5 px-4 lg:grid-cols-[1fr_340px]">
        <SectionCard icon={Search} title="Find a plant">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              run(query)
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Japanese barberry or Berberis thunbergii"
              aria-label="Plant name"
              className="text-base"
            />
            <Button type="submit" disabled={loading}>
              {loading ? <Loader2 className="animate-spin" /> : <Search />} Show map
            </Button>
          </form>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK_PICKS.map((p) => (
              <button
                key={p}
                type="button"
                disabled={loading}
                onClick={() => run(p)}
                className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-forest hover:bg-moss"
              >
                {p}
              </button>
            ))}
          </div>

          <div className="relative mt-4 overflow-hidden rounded-xl bg-[#eaf2f7]">
            {title && (
              <p className="pointer-events-none absolute left-3 top-2 z-10 max-w-[70%] rounded bg-white/80 px-2 py-0.5 font-display text-sm font-bold text-forest">
                {title}
              </p>
            )}
            <div ref={container} className="h-[380px] w-full sm:h-[520px]" aria-label="World map" />
            {mapState === 'loading' && (
              <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
                <Loader2 className="mr-2 inline size-5 animate-spin" /> Loading map…
              </div>
            )}
            {mapState === 'error' && (
              <div className="absolute inset-0 grid place-items-center bg-white/90 p-6 text-center text-sm text-danger">
                <p>
                  The map could not load: {mapError}
                  <br />
                  <span className="text-muted-foreground">The lists below still show the iNaturalist results.</span>
                </p>
              </div>
            )}
            {info && (
              <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-white/95 px-3 py-1.5 text-xs capitalize shadow">
                <strong>{info}</strong>
              </div>
            )}
          </div>

          <p
            className={cn(
              'mt-4 rounded-xl bg-[#eef4ea] p-3 text-sm',
              message.tone === 'ok' && 'text-leaf',
              message.tone === 'warn' && 'text-warn',
              message.tone === 'danger' && 'text-danger',
              message.tone === 'muted' && 'text-muted-foreground',
            )}
          >
            {loading && <Loader2 className="mr-2 inline size-4 animate-spin" />}
            {message.text}
          </p>

          {result && (
            <div className="mt-4 grid gap-3">
              {(['native', 'introduced', 'invasive', 'unknown'] as MapStatus[]).map(
                (s) =>
                  grouped[s].length > 0 && (
                    <details key={s} className="rounded-xl border p-3" open={s !== 'unknown'}>
                      <summary className="cursor-pointer text-sm font-semibold">
                        <span className="mr-2 inline-block h-3 w-4 rounded-sm align-middle" style={{ background: STATUS_COLORS[s] }} />
                        {LEGEND.find((l) => l.status === s)!.name} ({grouped[s].length})
                      </summary>
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{grouped[s].join(' · ')}</p>
                    </details>
                  ),
              )}
              {(result.unmatched.length > 0 || placed.unplaced.length > 0) && (
                <p className="text-xs text-muted-foreground">
                  Records that could not be placed on the map ({result.unmatched.length + placed.unplaced.length}):{' '}
                  {[...result.unmatched, ...placed.unplaced].join(', ')}.
                </p>
              )}
              <Link
                to="/research"
                search={{ q: result.scientificName }}
                className="inline-flex items-center gap-2 text-sm font-semibold text-leaf underline"
              >
                <BookOpen className="size-4" /> Read the full research on {result.scientificName}
              </Link>
            </div>
          )}
        </SectionCard>

        <SectionCard icon={Palette} title="Map colors" className="content-start self-start">
          <ul className="grid gap-3.5">
            {LEGEND.map((l) => (
              <li key={l.status} className="flex gap-3">
                <span className="mt-0.5 h-4 w-5 shrink-0 rounded-sm" style={{ background: STATUS_COLORS[l.status] }} />
                <span className="flex-1">
                  <span className="flex justify-between text-sm font-semibold">
                    {l.name}
                    {result && <span className="tabular-nums text-muted-foreground">{counts[l.status]}</span>}
                  </span>
                  <span className="block text-xs text-muted-foreground">{l.description}</span>
                </span>
              </li>
            ))}
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-4 w-5 shrink-0 overflow-hidden rounded-sm border">
                <span className="w-1/2" style={{ background: STATUS_COLORS.native }} />
                <span className="w-1/2" style={{ background: STATUS_COLORS.native, opacity: 0.42 }} />
              </span>
              <span className="flex-1">
                <span className="block text-sm font-semibold">Solid vs. lighter shade</span>
                <span className="block text-xs text-muted-foreground">
                  Solid: iNaturalist has a record for that exact state/province. Lighter: only the country has a record, so the
                  whole country is tinted and its provinces are outlined.
                </span>
              </span>
            </li>
            <li className="flex gap-3">
              <span className="mt-0.5 h-4 w-5 shrink-0 rounded-sm border bg-[#f4f4f0]" />
              <span className="flex-1">
                <span className="block text-sm font-semibold">No color · No record</span>
                <span className="block text-xs text-muted-foreground">
                  iNaturalist has no status for this place, so nothing is guessed.
                </span>
              </span>
            </li>
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">
            A color only appears if iNaturalist has a record for it, so a given plant may not show all four colors. Try
            the quick picks to see native, introduced and invasive ranges together. Pinch or scroll to zoom, drag to pan,
            tap a place for details.
          </p>
        </SectionCard>
      </div>
    </div>
  )
}
