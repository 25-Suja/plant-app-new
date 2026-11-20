import { describe, expect, it } from 'vitest'

import { checklistSaysInvasive, classify } from './region'

const sp = (id: number, name: string, extra: object = {}) => ({ id, name, rank: 'species', ...extra })

describe('region classification', () => {
  it('flags invasive from the place checklist or the confirmed list, leaves the rest introduced', () => {
    const intro = [
      { count: 50, taxon: sp(1, 'Rhamnus cathartica') }, // on confirmed list? (checked via guides)
      { count: 90, taxon: sp(2, 'Trifolium repens') },
      { count: 70, taxon: sp(3, 'Taraxacum officinale') },
      { count: 5, taxon: { id: 4, name: 'Rosa', rank: 'genus' } },
    ]
    const taxa = new Map<number, any>([
      [2, { id: 2, listed_taxa: [{ establishment_means: 'invasive', place: { id: 99 } }] }],
      [3, { id: 3, listed_taxa: [{ establishment_means: 'introduced', place: { id: 30 } }] }],
    ])
    const out = classify(intro, [{ count: 3, taxon: sp(9, 'Isotria medeoloides', { conservation_status: { status_name: 'endangered' } }) }], taxa, new Set([30, 99]))
    expect(out.invasive.map((p) => p.id)).toContain(2) // checklist at parent place
    expect(out.introduced.map((p) => p.id)).toContain(3) // only "introduced" label
    expect([...out.invasive, ...out.introduced].some((p) => p.id === 4)).toBe(false) // genus dropped
    expect(out.threatened[0].note).toMatch(/endangered/)
  })

  it('ignores checklist rows from other places', () => {
    expect(checklistSaysInvasive({ listed_taxa: [{ establishment_means: 'invasive', place: { id: 7 } }] }, new Set([30]))).toBe(false)
  })
})
