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
