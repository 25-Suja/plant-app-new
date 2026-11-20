// Curated look-alike notes for confusable plants on the GlowBots invasive list.
// Only well-established field marks are listed here.

import { findGuide } from './plants'

const bin = (name: string) => name.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')

const PAIRS: Record<string, string> = {
  'frangula alnus':
    'Glossy buckthorn: leaf edges smooth (not toothed), glossy upper surface, 8–9 vein pairs, no thorns, buds without scales (rusty-hairy), pale dotted lenticels on twigs.',
  'rhamnus cathartica':
    'Common buckthorn: leaf edges finely toothed, 3–5 vein pairs that curve toward the tip, often a thorn at the twig tip, scaly buds, orange inner bark.',
  'celastrus orbiculatus':
    'Oriental bittersweet: flowers and fruit in small clusters along the stem (at leaf axils); leaves rounded and often wider than long.',
  'celastrus scandens':
    'American bittersweet (native): flowers and fruit in clusters at the stem tips; leaves longer and more pointed.',
}

const WITH: Record<string, string[]> = {
  'frangula alnus': ['rhamnus cathartica'],
  'rhamnus cathartica': ['frangula alnus'],
  'celastrus orbiculatus': ['celastrus scandens'],
  'celastrus scandens': ['celastrus orbiculatus'],
}

/** Field marks that separate this plant from its usual look-alikes (empty string if we have none). */
export function fieldMarks(scientificName: string): string {
  const b = bin(scientificName)
  const grouped = groupOf(scientificName)?.species[b]
  if (grouped) return `${grouped.common}: ${grouped.marks}`
  return PAIRS[b] ?? findGuide(scientificName)?.identifyTip ?? ''
}

/** Side-by-side marks for two candidates, if we have curated notes for either. */
export function compareMarks(a: string, b: string): string[] {
  const out: string[] = []
  for (const n of [a, b]) {
    const m = fieldMarks(n)
    if (m) out.push(m)
  }
  return out
}

export const knownLookAlikes = (scientificName: string) => WITH[bin(scientificName)] ?? []

// ---------------------------------------------------------------------------
// Groups of plants that cannot be reliably separated from a photo alone.
// Every field mark below is taken from the cited sources; nothing is added from memory.
// ---------------------------------------------------------------------------

export type GroupSpecies = { common: string; marks: string }
export type LookAlikeGroup = {
  genus: string
  label: string
  commonNames: string[]
  /** Species cannot be named reliably without mature flowers/fruit. */
  speciesNeedsFlowers: boolean
  summary: string
  evidenceTips: string[]
  species: Record<string, GroupSpecies>
  sources: { label: string; url: string }[]
}

export const GROUPS: LookAlikeGroup[] = [
  {
    genus: 'cuscuta',
    label: 'Dodder (Cuscuta)',
    commonNames: ["devil's guts", 'love vine', 'strangleweed', 'goldthread', 'hellbine', "devil's hair"],
    speciesNeedsFlowers: true,
    summary:
      'Dodders are leafless, thread-like yellow, orange or green parasitic vines that twine over other plants. "Devil\'s guts" is a general name for dodders, not a separate species. A photo can show it is a dodder, but sources state that dodder species cannot be identified until they develop mature flowers, and that even then most people cannot tell them apart — so treat the species name as a suggestion.',
    evidenceTips: [
      'Close-ups of the flowers (a hand lens helps) and of any capsules.',
      'Stem thickness next to a coin or pencil, plus its color and any spots.',
      'The host plant it is climbing, and whether the host is woody (shrub or tree) or herbaceous.',
    ],
    species: {
      'cuscuta campestris': {
        common: 'Field dodder / golden dodder',
        marks:
          'Flowers white, about 2–3 mm, with 5 corolla lobes that are pointed with inward-bent tips; calyx lobes broad and not strongly overlapping; flowers and fruit not glandular; capsule without prominent ribs or wings; smooth, roundish stems. Mostly on herbaceous hosts in disturbed ground.',
      },
      'cuscuta gronovii': {
        common: 'Swamp dodder / common dodder',
        marks:
          'Flowers and fruit often look glandular (dotted); corolla lobes blunt and straight at the tip; flowers on short stalks; capsule flask-shaped with a thick collar at the top.',
      },
      'cuscuta americana': {
        common: 'American dodder',
        marks:
          'Small flowers (about 2–3 mm) in dense, nearly stalkless clusters; styles separate from the base; calyx lobes blunt and much shorter than the tube; on woody plants. Keyed in the Florida flora, so check that it has been recorded near you.',
      },
      'cuscuta japonica': {
        common: 'Japanese dodder',
        marks:
          'Stems noticeably thicker than other dodders ("spaghetti-like"), pale yellow or yellow-gold with red spots and streaks; flowers pale yellow to cream, stalkless, widely spaced along a spike-like cluster; large capsule about 5 mm. Often on trees and shrubs; it rarely flowers.',
      },
    },
    sources: [
      { label: 'Bugwood: Dodder (host and identification notes)', url: 'https://wiki.bugwood.org/HPIPM:Dodder' },
      { label: 'Key to the dodders of Alabama and adjacent states (Phytoneuron 2013)', url: 'https://www.phytoneuron.net/2013Phytoneuron/74PhytoN-CuscutaAlabama.pdf' },
      { label: 'Go Botany: field dodder', url: 'https://gobotany.nativeplanttrust.org/species/cuscuta/campestris/' },
      { label: 'UC IPM: Dodder', url: 'https://ipm.ucanr.edu/home-and-landscape/dodder/' },
      { label: 'Invasive.org: Japanese dodder', url: 'https://www.invasive.org/browse/subinfo.cfm?sub=5446' },
    ],
  },
]

export function groupOf(scientificName: string): LookAlikeGroup | undefined {
  const genus = bin(scientificName).split(' ')[0]
  return GROUPS.find((g) => g.genus === genus)
}

/** Same species, or a genus-only answer ("Cuscuta sp.") that matches the other's genus. */
export function sameTaxon(a: string, b: string): boolean {
  const [ga, sa = ''] = bin(a).split(' ')
  const [gb, sb = ''] = bin(b).split(' ')
  if (ga !== gb) return false
  const generic = (s: string) => s === '' || s === 'sp.' || s === 'sp' || s === 'spp.' || s === 'spp'
  return sa === sb || generic(sa) || generic(sb)
}
