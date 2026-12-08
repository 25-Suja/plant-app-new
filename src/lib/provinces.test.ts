import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { countryCode } from './countries'
import { buildProvinceIndex, matchProvince, type ProvinceCollection } from './provinces'

const fc = JSON.parse(readFileSync('public/data/provinces.json', 'utf8')) as ProvinceCollection
const index = buildProvinceIndex(fc)

describe('province boundaries', () => {
  it('covers the whole world', () => {
    expect(fc.features.length).toBeGreaterThan(4000)
    expect(new Set(fc.features.map((f) => f.properties.iso_a2)).size).toBeGreaterThan(200)
  })

  it.each([
    ['Connecticut', 'US', 'Connecticut'],
    ['Ontario', 'CA', 'Ontario'],
    ['Queensland', 'AU', 'Queensland'],
    ['Hokkaido', 'JP', 'Hokkaidō'],
    ['Bavaria', 'DE', 'Bayern'],
    ['Guangdong', 'CN', 'Guangdong'],
  ])('matches %s, %s', (name, iso, expected) => {
    const ids = matchProvince(name, iso, index)
    expect(ids.length).toBeGreaterThan(0)
    expect(ids.map((id) => index.info.get(id)!.name)).toContain(expected)
  })

  it('leaves places without a boundary unplaced (UK nations are split into districts)', () => {
    expect(matchProvince('England', 'GB', index)).toEqual([])
  })

  it('does not guess when a name is ambiguous or unknown', () => {
    expect(matchProvince('Atlantis', 'US', index)).toEqual([])
    expect(matchProvince('Springfield', null, index)).toEqual([])
  })
})

describe('country names', () => {
  it('maps the plant database names to ISO codes', () => {
    expect(countryCode('United States')).toBe('US')
    expect(countryCode('Czech Republic')).toBe('CZ')
    expect(countryCode("Côte d'Ivoire")).toBe('CI')
    expect(countryCode('Narnia')).toBeNull()
  })
})
