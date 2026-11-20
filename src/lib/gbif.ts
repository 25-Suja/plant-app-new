// GBIF (Global Biodiversity Information Facility) checks. Free, no key.
//  - matchName: resolves a name to GBIF's accepted species name (catches synonyms / outdated names)
//  - countInBox: how many GBIF occurrence records of the species exist inside a bounding box
// GBIF is a records database, not a photo identifier: it only helps judge whether a candidate is plausible for the area.

import { getJson, qs } from './inat'

const GBIF = 'https://api.gbif.org/v1'
const INAT = 'https://api.inaturalist.org/v1'

export type BBox = { south: number; north: number; west: number; east: number }
export type GbifMatch = { key: number; acceptedName: string; synonym: boolean }

/** Bounding box of an iNaturalist place (null if unavailable). */
export function bboxOf(place: any): BBox | null {
  const ring: number[][] | undefined = place?.bounding_box_geojson?.coordinates?.[0]
  if (!Array.isArray(ring) || ring.length < 3) return null
  const lngs = ring.map((p) => p[0])
  const lats = ring.map((p) => p[1])
  const box = { west: Math.min(...lngs), east: Math.max(...lngs), south: Math.min(...lats), north: Math.max(...lats) }
  return Object.values(box).every(Number.isFinite) ? box : null
}

export async function placeBox(placeId: number): Promise<BBox | null> {
  try {
    return bboxOf((await getJson(`${INAT}/places/${placeId}`, 0)).results?.[0])
  } catch {
    return null
  }
}

/** Interpret a GBIF /species/match response. Only exact/fuzzy species-level matches count. */
export function parseMatch(m: any, asked: string): GbifMatch | null {
  if (!m || m.matchType === 'NONE' || !m.usageKey) return null
  if (m.rank && m.rank !== 'SPECIES' && m.rank !== 'SUBSPECIES' && m.rank !== 'VARIETY') return null
  const key = Number(m.acceptedUsageKey ?? m.usageKey)
  const acceptedName = String(m.species ?? m.canonicalName ?? '')
  if (!key || !acceptedName) return null
  const norm = (s: string) => s.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')
  return { key, acceptedName, synonym: norm(acceptedName) !== norm(asked) }
}

export async function matchName(name: string): Promise<GbifMatch | null> {
  try {
    return parseMatch(await getJson(`${GBIF}/species/match?${qs({ name, kingdom: 'Plantae', strict: 'false' })}`, 0), name)
  } catch {
    return null
  }
}

export async function countInBox(taxonKey: number, box: BBox): Promise<number | null> {
  try {
    const j = await getJson(
      `${GBIF}/occurrence/search?${qs({
        taxonKey,
        hasCoordinate: 'true',
        hasGeospatialIssue: 'false',
        occurrenceStatus: 'PRESENT',
        decimalLatitude: `${box.south},${box.north}`,
        decimalLongitude: `${box.west},${box.east}`,
        limit: 0,
      })}`,
      0,
    )
    return typeof j.count === 'number' ? j.count : null
  } catch {
    return null
  }
}

/** Combine iNaturalist and GBIF record counts: unknown stays unknown; zero only if every source that answered says zero. */
export function localTotal(inat: number | null | undefined, gbif: number | null | undefined): number | null {
  const known = [inat, gbif].filter((n): n is number => typeof n === 'number')
  return known.length ? Math.max(...known) : null
}
