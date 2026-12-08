import { describe, expect, it } from 'vitest'

import { decideStatus } from './invasive'

const lt = (id: number, name: string, m: string) => ({ establishment_means: m, place: { id, name, display_name: name } })
const H = [30, 1] // state 30, country 1

describe('decideStatus', () => {
  it('trusts an the plant database invasive label at the place, for a plant not on our list', () => {
    const v = decideStatus([lt(30, 'Ohio, US', 'invasive')], H, 'Euonymus alatus')
    expect(v.status).toBe('confirmed invasive')
  })
  it('uses a country-level invasive label when the state only says introduced', () => {
    const v = decideStatus([lt(30, 'Ohio, US', 'introduced'), lt(1, 'United States', 'invasive')], H, 'Persicaria perfoliata')
    expect(v.status).toBe('confirmed invasive')
  })
  it('calls introduced + invasive elsewhere "likely invasive" and says so', () => {
    const v = decideStatus([lt(30, 'Ohio, US', 'introduced'), lt(99, 'New Zealand', 'invasive')], H, 'Cotoneaster franchetii')
    expect(v.status).toBe('likely invasive')
    expect(v.note).toMatch(/New Zealand/)
  })
  it('never flags a native plant, even if invasive elsewhere', () => {
    const v = decideStatus([lt(30, 'Ohio, US', 'native'), lt(99, 'Spain', 'invasive')], H, 'Prunus serotina')
    expect(v.status).toBe('native')
  })
  it('plain introduced stays introduced when nothing says invasive', () => {
    expect(decideStatus([lt(30, 'Ohio, US', 'introduced')], H, 'Taraxacum officinale').status).toBe('introduced')
  })
  it('unknown area lists where it is invasive but does not label it', () => {
    const v = decideStatus([lt(99, 'Spain', 'invasive')], H, 'Xus yus')
    expect(v.status).toBe('unknown / not recorded')
    expect(v.note).toMatch(/Spain/)
  })
  it('uses the most specific place label (state over country)', () => {
    expect(decideStatus([lt(1, 'United States', 'introduced'), lt(30, 'Ohio, US', 'native')], H, 'Aa bb').status).toBe('native')
  })
})
