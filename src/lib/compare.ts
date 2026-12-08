// Look-alike comparison for ANY plant, built from real data:
//  - iNaturalist "similar species" (species the community often confuses it with)
//  - other species of the same genus recorded in the selected area
//  - curated field marks (src/lib/lookalikes.ts) where we have them
//  - written descriptions quoted from Wikipedia
// Nothing is generated: if a source has nothing, the card says so.

import { getJson, qs } from './inat'
import { fieldMarks } from './lookalikes'
import { fetchWikipedia, topicOf } from './research'

const API = 'https://api.inaturalist.org/v1'
const bin = (n: string) => n.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')

export type LookAlike = {
  id: number
  name: string
  common?: string
  photo?: { url: string; credit: string }
  why: string[]
  localRecords?: number
  curatedMarks?: string
  description?: string
  wikiUrl?: string
  inatUrl: string
}

export type LookAlikeResult = { main: LookAlike; others: LookAlike[]; genus?: string; usedPlace: boolean }

type RawCount = { count: number; taxon: any }

/** First ~maxChars of a text, cut at a sentence end. */
export function excerpt(text: string, maxChars = 650): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxChars) return clean
  const cut = clean.slice(0, maxChars)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '))
  return (end > maxChars * 0.5 ? cut.slice(0, end + 1) : cut.trimEnd() + '…').trim()
}

/** Merge "often confused" and "same genus nearby" lists: dedupe, drop the plant itself, keep the best few. */
export function mergeLookAlikes(
  mainId: number,
  similar: RawCount[],
  congeners: RawCount[],
  limit = 5,
): { taxon: any; why: string[]; localRecords?: number }[] {
  const byId = new Map<number, { taxon: any; why: string[]; localRecords?: number; score: number }>()
  const add = (id: number, taxon: any, why: string, score: number, local?: number) => {
    if (!id || id === mainId) return
    const cur = byId.get(id)
    if (cur) {
      if (!cur.why.includes(why)) cur.why.push(why)
      cur.score += score
      if (local !== undefined) cur.localRecords = local
    } else byId.set(id, { taxon, why: [why], localRecords: local, score })
  }
  similar.forEach((s, i) =>
    add(s.taxon?.id, s.taxon, `Often confused with it by the community (${s.count} identifications)`, 100 - i),
  )
  congeners.forEach((c, i) =>
    add(c.taxon?.id, c.taxon, `Same genus${c.count ? `, ${c.count.toLocaleString()} research-grade records in this area` : ''}`, 60 - i, c.count),
  )
  return [...byId.values()]
    .filter((x) => x.taxon?.rank === 'species' || x.taxon?.rank === 'hybrid' || !x.taxon?.rank)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _s, ...rest }) => rest)
}

async function descriptionFor(wikiUrl: string | undefined, name: string): Promise<{ text?: string; url?: string }> {
  try {
    let host = 'en.wikipedia.org'
    let title = name
    if (wikiUrl) {
      const u = new URL(wikiUrl)
      if (u.hostname.endsWith('wikipedia.org')) host = u.hostname
      title = decodeURIComponent(u.pathname.replace(/^\/wiki\//, '')).replace(/_/g, ' ')
    }
    const page = await fetchWikipedia(title, host)
    if (!page) return {}
    const looks = page.sections.find((s) => topicOf(s.heading) === 'looks')
    const text = looks?.text || page.lead
    return { text: text ? excerpt(text) : undefined, url: page.url }
  } catch {
    return {}
  }
}

export async function loadLookAlikes(scientificName: string, placeId?: number): Promise<LookAlikeResult> {
  const found = await getJson(`${API}/taxa?${qs({ q: scientificName, rank: 'species', per_page: 5 })}`, 1)
  const hit =
    (found.results ?? []).find((r: any) => bin(r.name ?? '') === bin(scientificName) || bin(r.matched_term ?? '') === bin(scientificName)) ??
    found.results?.[0]
  if (!hit?.id) throw new Error(`The plant database does not know "${scientificName}".`)

  const detail = (await getJson(`${API}/taxa/${hit.id}`, 1)).results?.[0]
  const genusId: number | undefined = (detail?.ancestors ?? []).find((a: any) => a.rank === 'genus')?.id
  const genus: string | undefined = (detail?.ancestors ?? []).find((a: any) => a.rank === 'genus')?.name
  const place: Record<string, string | number> = placeId ? { place_id: placeId } : {}

  const [similar, congeners] = await Promise.all([
    getJson(`${API}/identifications/similar_species?${qs({ taxon_id: hit.id, ...place })}`, 0).catch(() => ({ results: [] })),
    genusId
      ? getJson(`${API}/observations/species_counts?${qs({ taxon_id: genusId, quality_grade: 'research', per_page: 12, ...place })}`, 0).catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
  ])

  const picked = mergeLookAlikes(hit.id, similar.results ?? [], congeners.results ?? [])
  const mainLocal = (congeners.results ?? []).find((c: RawCount) => c.taxon?.id === hit.id)?.count as number | undefined

  // One call for photos and Wikipedia links of everyone shown.
  const ids = [hit.id, ...picked.map((p) => p.taxon.id)]
  const full: any[] = (await getJson(`${API}/taxa/${ids.join(',')}`, 0).catch(() => ({ results: [] }))).results ?? []
  const info = new Map<number, any>(full.map((t) => [t.id, t]))

  const build = async (id: number, base: any, why: string[], local?: number): Promise<LookAlike> => {
    const t = info.get(id) ?? base
    const name: string = t?.name ?? base?.name ?? ''
    const photo = t?.default_photo
    const desc = await descriptionFor(t?.wikipedia_url, name)
    return {
      id,
      name,
      common: t?.preferred_common_name ?? base?.preferred_common_name,
      photo: photo?.medium_url ? { url: photo.medium_url, credit: photo.attribution ?? '' } : undefined,
      why,
      localRecords: local,
      curatedMarks: fieldMarks(name) || undefined,
      description: desc.text,
      wikiUrl: desc.url,
      inatUrl: `https://www.inaturalist.org/taxa/${id}`,
    }
  }

  const [main, ...others] = await Promise.all([
    build(hit.id, hit, ['This result'], mainLocal),
    ...picked.map((p) => build(p.taxon.id, p.taxon, p.why, p.localRecords)),
  ])
  return { main, others, genus, usedPlace: !!placeId }
}
