import { describe, expect, it } from 'vitest'

import { bboxOf, localTotal, parseMatch } from './gbif'

describe('gbif helpers', () => {
  it('reads a bounding box from an the plant database place', () => {
    const b = bboxOf({ bounding_box_geojson: { coordinates: [[[-85, 38], [-80, 38], [-80, 42], [-85, 42], [-85, 38]]] } })
    expect(b).toEqual({ west: -85, east: -80, south: 38, north: 42 })
    expect(bboxOf({})).toBeNull()
  })
  it('flags a synonym and uses the accepted key', () => {
    const m = parseMatch({ usageKey: 1, acceptedUsageKey: 2, species: 'Frangula alnus', rank: 'SPECIES', matchType: 'EXACT' }, 'Rhamnus frangula')
    expect(m).toEqual({ key: 2, acceptedName: 'Frangula alnus', synonym: true })
  })
  it('rejects genus-level and non-matches', () => {
    expect(parseMatch({ usageKey: 1, rank: 'GENUS', matchType: 'HIGHERRANK' }, 'Rhamnus')).toBeNull()
    expect(parseMatch({ matchType: 'NONE' }, 'x y')).toBeNull()
  })
  it('combines counts: zero only if every answering source says zero', () => {
    expect(localTotal(0, 0)).toBe(0)
    expect(localTotal(0, 40)).toBe(40)
    expect(localTotal(null, 3)).toBe(3)
    expect(localTotal(null, null)).toBeNull()
  })
})
