// "What invasive and threatened plants are in this state?" - built only from iNaturalist data.
// Public iNaturalist read endpoints need no key, so none is used (their API token is a 24-hour login
// token meant for writing data, and would just stop working).
//
// How each list is made:
//  - Threatened: plants iNaturalist marks as threatened in the place (observations?threatened=true).
//  - Invasive: plants iNaturalist labels "introduced" in the place, then flagged INVASIVE only if
//    (a) iNaturalist's checklist for the place (or a parent place) says establishment = invasive, or
//    (b) the plant is on this app's own confirmed-invasive list. The rest are listed as "introduced".
// The lists come from what people have recorded, so they are not complete inventories.

import { getJson, qs } from './inat'
import { isConfirmedInvasive } from './plants'

const API = 'https://api.inaturalist.org/v1'

export type RegionPlant = {
  id: number
  name: string
  common?: string
  photo?: string
  records: number
  note: string
}

export type RegionResult = {
  placeName: string
  invasive: RegionPlant[]
  introduced: RegionPlant[]
  threatened: RegionPlant[]
  checkedChecklists: boolean
}

type Raw = { count: number; taxon: any }

const toPlant = (r: Raw, note: string): RegionPlant => ({
  id: r.taxon.id,
  name: r.taxon.name,
  common: r.taxon.preferred_common_name,
  photo: r.taxon.default_photo?.square_url ?? r.taxon.default_photo?.medium_url,
  records: r.count,
  note,
})

const isSpecies = (r: Raw) => !!r?.taxon?.id && !!r.taxon.name && (!r.taxon.rank || r.taxon.rank === 'species' || r.taxon.rank === 'hybrid')

/** Does iNaturalist's checklist say this plant is invasive in the place (or a parent place)? */
export function checklistSaysInvasive(taxon: any, placeIds: Set<number>): boolean {
  return (taxon?.listed_taxa ?? []).some(
    (lt: any) =>
      String(lt?.establishment_means ?? '').toLowerCase() === 'invasive' &&
      (placeIds.has(lt?.place?.id) || placeIds.has(lt?.place_id)),
  )
}

export function threatNote(taxon: any): string {
  const cs = taxon?.conservation_status
  const label = cs?.status_name || cs?.status
  return label ? `Conservation status: ${String(label).replace(/_/g, ' ')} (iNaturalist)` : 'Marked threatened in this place on iNaturalist'
}

/** Pure sorting/classification step (tested with fixtures). */
export function classify(
  introduced: Raw[],
  threatened: Raw[],
  taxaById: Map<number, any>,
  placeIds: Set<number>,
): Pick<RegionResult, 'invasive' | 'introduced' | 'threatened'> {
  const invasive: RegionPlant[] = []
  const other: RegionPlant[] = []
  for (const r of introduced.filter(isSpecies)) {
    const full = taxaById.get(r.taxon.id) ?? r.taxon
    const byChecklist = checklistSaysInvasive(full, placeIds)
    const byList = isConfirmedInvasive(r.taxon.name)
    if (byChecklist || byList) {
      invasive.push(
        toPlant(
          r,
          byChecklist && byList
            ? 'Invasive here per the iNaturalist checklist, and on our confirmed-invasive list'
            : byChecklist
              ? 'Labeled invasive here in the iNaturalist checklist'
              : 'On our confirmed-invasive list; iNaturalist records it as introduced here',
        ),
      )
    } else other.push(toPlant(r, 'Introduced here (not labeled invasive in the data we checked)'))
  }
  const byRecords = (a: RegionPlant, b: RegionPlant) => b.records - a.records
  return {
    invasive: invasive.sort(byRecords),
    introduced: other.sort(byRecords),
    threatened: threatened
      .filter(isSpecies)
      .map((r) => toPlant(r, threatNote(r.taxon)))
      .sort(byRecords),
  }
}

export async function loadRegion(placeId: number, placeName: string): Promise<RegionResult> {
  const base = { place_id: placeId, iconic_taxa: 'Plantae', quality_grade: 'research', captive: 'false' }
  const [intro, thr, place] = await Promise.all([
    getJson(`${API}/observations/species_counts?${qs({ ...base, introduced: 'true', per_page: 200 })}`, 1),
    getJson(`${API}/observations/species_counts?${qs({ ...base, threatened: 'true', per_page: 200 })}`, 1),
    getJson(`${API}/places/${placeId}`, 0).catch(() => null),
  ])

  const placeIds = new Set<number>([placeId, ...((place?.results?.[0]?.ancestor_place_ids as number[]) ?? [])])
  const introduced: Raw[] = (intro.results ?? []).filter(isSpecies)

  // Look up checklist labels for the most-recorded introduced plants, 30 per request.
  const taxaById = new Map<number, any>()
  let checked = true
  const ids = introduced.slice(0, 90).map((r) => r.taxon.id)
  for (let i = 0; i < ids.length; i += 30) {
    try {
      const j = await getJson(`${API}/taxa/${ids.slice(i, i + 30).join(',')}`, 0)
      for (const t of j.results ?? []) taxaById.set(t.id, t)
    } catch {
      checked = false
    }
  }

  return { placeName, ...classify(introduced, thr.results ?? [], taxaById, placeIds), checkedChecklists: checked && ids.length > 0 }
}
