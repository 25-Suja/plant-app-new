// Invasive-status check for ANY plant, driven by iNaturalist's own place checklists.
// This app's built-in list of disposal guides is only used as an extra signal, never as the gate.
//
// iNaturalist labels a plant per place as: native, endemic, introduced, naturalized, invasive ...
// Verdicts:
//   'confirmed invasive' - iNaturalist labels it invasive in the selected place, its state, or its country
//                          (or it is introduced there AND on this app's confirmed-invasive disposal list)
//   'likely invasive'    - iNaturalist says it is introduced/naturalized in the selected area AND labels it
//                          invasive in other places. Real status here is not recorded as invasive, so the app says so.
//   'introduced' / 'naturalized' / 'native' / 'endemic' - iNaturalist's label for the area
//   'unknown / not recorded' - no label for the area (any "invasive elsewhere" places are listed in the note)

import { getJson, qs, checkNativeStatus } from './inat'
import { isConfirmedInvasive } from './plants'

const API = 'https://api.inaturalist.org/v1'
const bin = (n: string) => n.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')

export type InvasiveVerdict = {
  status: string
  note: string
  invasiveIn: string[]
  /** What iNaturalist actually returned for the selected place and its parents, so the result can be checked. */
  evidence?: { place: string; means: string }[]
  recordsRead?: number
  taxonId?: number
}

const means = (lt: any): string => String(lt?.establishment_means ?? lt?.establishment_means?.establishment_means ?? '').toLowerCase()
const placeIdOf = (lt: any): number | undefined => lt?.place?.id ?? lt?.place_id

/**
 * Pure decision step. `hierarchy` = the selected place id followed by its parents (state, country...),
 * most specific first.
 */
export function decideStatus(listedTaxa: any[], hierarchy: number[], scientificName: string): InvasiveVerdict {
  const rows = (listedTaxa ?? []).filter((lt) => means(lt))
  const inHierarchy = new Set(hierarchy)

  // iNaturalist's label from the most specific place that has one.
  let here: { means: string; placeName: string } | null = null
  for (const id of hierarchy) {
    const hit = rows.find((lt) => placeIdOf(lt) === id)
    if (hit) {
      here = { means: means(hit), placeName: hit.place?.display_name ?? hit.place?.name ?? '' }
      break
    }
  }
  // Does ANY place in the selected place's hierarchy call it invasive? (A state may say "introduced" while the country says "invasive".)
  const invasiveInHierarchy = rows.find((lt) => means(lt) === 'invasive' && inHierarchy.has(placeIdOf(lt) as number))

  const invasiveElsewhere = [
    ...new Set(
      rows
        .filter((lt) => means(lt) === 'invasive' && !inHierarchy.has(placeIdOf(lt) as number))
        .map((lt) => String(lt.place?.display_name ?? lt.place?.name ?? ''))
        .filter(Boolean),
    ),
  ]
  const shortList = invasiveElsewhere.slice(0, 4)
  const elsewhereText = invasiveElsewhere.length
    ? `The plant database labels it invasive in ${shortList.join(', ')}${invasiveElsewhere.length > shortList.length ? ` and ${invasiveElsewhere.length - shortList.length} more places` : ''}.`
    : ''

  const nativeHere = here?.means === 'native' || here?.means === 'endemic'
  if (nativeHere) return { status: here!.means, note: `The plant database lists it as ${here!.means} in ${here!.placeName}.`, invasiveIn: invasiveElsewhere }

  if (invasiveInHierarchy) {
    const where = invasiveInHierarchy.place?.display_name ?? invasiveInHierarchy.place?.name ?? 'this area'
    return { status: 'confirmed invasive', note: `The plant database labels it invasive in ${where}.`, invasiveIn: invasiveElsewhere }
  }
  if (here?.means === 'invasive') {
    return { status: 'confirmed invasive', note: `The plant database labels it invasive in ${here.placeName}.`, invasiveIn: invasiveElsewhere }
  }

  const introducedHere = here?.means === 'introduced' || here?.means === 'naturalized' || here?.means === 'naturalised'
  if (introducedHere) {
    if (isConfirmedInvasive(scientificName)) {
      return { status: 'confirmed invasive', note: `The plant database records it as ${here!.means} in ${here!.placeName}, and it is on this app's confirmed-invasive list.`, invasiveIn: invasiveElsewhere }
    }
    if (invasiveElsewhere.length) {
      return {
        status: 'likely invasive',
        note: `The plant database records it as ${here!.means} here (not specifically "invasive"). ${elsewhereText} Treat it as a likely invasive and check local rules.`,
        invasiveIn: invasiveElsewhere,
      }
    }
    return { status: here!.means, note: `The plant database records it as ${here!.means} in ${here!.placeName}; its place records do not label it invasive here.`, invasiveIn: [] }
  }

  // No label for the area.
  return {
    status: 'unknown / not recorded',
    note: invasiveElsewhere.length ? `The plant database has no label for this area. ${elsewhereText}` : '',
    invasiveIn: invasiveElsewhere,
  }
}

/** Full check: finds the taxon, reads all of its place labels, and decides. Falls back to the older per-place lookup. */
export async function checkInvasiveStatus(scientificName: string, placeId: number): Promise<InvasiveVerdict> {
  try {
    const found = await getJson(`${API}/taxa?${qs({ q: scientificName, rank: 'species', per_page: 5 })}`, 1)
    const hit = (found.results ?? []).find((r: any) => bin(r.name ?? '') === bin(scientificName) || bin(r.matched_term ?? '') === bin(scientificName))
    if (!hit?.id) throw new Error('taxon not found')
    const [detail, place] = await Promise.all([
      getJson(`${API}/taxa/${hit.id}`, 1),
      getJson(`${API}/places/${placeId}`, 0).catch(() => null),
    ])
    // ancestor_place_ids runs from the broadest place to the nearest parent; reverse so the nearest comes first.
    const ancestors: number[] = [...((place?.results?.[0]?.ancestor_place_ids as number[]) ?? [])].reverse()
    const hierarchy = [placeId, ...ancestors.filter((id) => id !== placeId)]
    const listed: any[] = detail.results?.[0]?.listed_taxa ?? []
    const inH = new Set(hierarchy)
    const evidence = listed
      .filter((lt) => means(lt) && inH.has(placeIdOf(lt) as number))
      .map((lt) => ({ place: String(lt.place?.display_name ?? lt.place?.name ?? placeIdOf(lt)), means: means(lt) }))
    const verdict = { ...decideStatus(listed, hierarchy, scientificName), evidence, recordsRead: listed.length, taxonId: hit.id as number }
    if (verdict.status !== 'unknown / not recorded') return verdict

    // Checklists on the taxon had nothing for this area: try the per-place lookup used before.
    const old = await checkNativeStatus(scientificName, placeId)
    if (old === 'error checking status' || old === 'unknown / not recorded') return verdict
    return { status: old === 'introduced' && isConfirmedInvasive(scientificName) ? 'confirmed invasive' : old, note: `The plant database records it as ${old} here.`, invasiveIn: verdict.invasiveIn }
  } catch {
    const old = await checkNativeStatus(scientificName, placeId)
    return { status: old === 'introduced' && isConfirmedInvasive(scientificName) ? 'confirmed invasive' : old, note: '', invasiveIn: [] }
  }
}
