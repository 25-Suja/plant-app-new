import { afterEach, describe, expect, it, vi } from 'vitest'

import { excerpt, loadLookAlikes, mergeLookAlikes } from './compare'

const t = (id: number, name: string, rank = 'species') => ({ id, name, rank })

describe('mergeLookAlikes', () => {
  it('drops the plant itself, merges duplicates and ranks "often confused" first', () => {
    const out = mergeLookAlikes(
      1,
      [{ count: 40, taxon: t(2, 'Rhamnus cathartica') }, { count: 3, taxon: t(1, 'Frangula alnus') }],
      [{ count: 900, taxon: t(2, 'Rhamnus cathartica') }, { count: 50, taxon: t(3, 'Frangula caroliniana') }, { count: 7, taxon: t(1, 'Frangula alnus') }],
    )
    expect(out.map((o) => o.taxon.id)).toEqual([2, 3])
    expect(out[0].why).toHaveLength(2)
    expect(out[0].localRecords).toBe(900)
  })

  it('ignores genera and other non-species ranks', () => {
    const out = mergeLookAlikes(1, [{ count: 5, taxon: t(9, 'Rhamnus', 'genus') }], [])
    expect(out).toEqual([])
  })
})

describe('excerpt', () => {
  it('cuts long text at a sentence end', () => {
    const long = 'First sentence is here. ' + 'Second sentence goes on and on. '.repeat(40)
    const e = excerpt(long, 100)
    expect(e.length).toBeLessThanOrEqual(101)
    expect(e.endsWith('.')).toBe(true)
  })
})

describe('loadLookAlikes', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds the comparison from the plant database and Wikipedia responses', async () => {
    const json = (o: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(o) })
    vi.stubGlobal('fetch', (input: string) => {
      const u = String(input)
      if (u.includes('/taxa?')) return json({ results: [{ id: 1, name: 'Frangula alnus' }] })
      if (/\/taxa\/1,2/.test(u))
        return json({
          results: [
            { id: 1, name: 'Frangula alnus', preferred_common_name: 'glossy buckthorn', default_photo: { medium_url: 'x', attribution: '(c) a' }, wikipedia_url: 'https://en.wikipedia.org/wiki/Frangula_alnus' },
            { id: 2, name: 'Rhamnus cathartica', preferred_common_name: 'common buckthorn', wikipedia_url: 'https://en.wikipedia.org/wiki/Rhamnus_cathartica' },
          ],
        })
      if (u.includes('/taxa/1')) return json({ results: [{ id: 1, name: 'Frangula alnus', ancestors: [{ id: 50, rank: 'genus', name: 'Frangula' }] }] })
      if (u.includes('similar_species')) return json({ results: [{ count: 12, taxon: { id: 2, name: 'Rhamnus cathartica', rank: 'species' } }] })
      if (u.includes('species_counts')) return json({ results: [{ count: 4200, taxon: { id: 1, name: 'Frangula alnus', rank: 'species' } }] })
      if (u.includes('wikipedia.org'))
        return json({ query: { pages: { 9: { title: 'X', fullurl: 'https://en.wikipedia.org/wiki/X', extract: 'Lead text.\n\n== Description ==\nLeaves are glossy.' } } } })
      return json({ results: [] })
    })
    const r = await loadLookAlikes('Frangula alnus', 49)
    expect(r.main.name).toBe('Frangula alnus')
    expect(r.main.localRecords).toBe(4200)
    expect(r.main.curatedMarks).toMatch(/smooth/)
    expect(r.others.map((o) => o.name)).toEqual(['Rhamnus cathartica'])
    expect(r.others[0].why[0]).toMatch(/often confused/i)
    expect(r.others[0].curatedMarks).toMatch(/toothed/)
    expect(r.others[0].description).toBe('Leaves are glossy.')
    expect(r.genus).toBe('Frangula')
  })
})
