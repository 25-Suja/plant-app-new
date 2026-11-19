import { describe, expect, it } from 'vitest'

import { combineIdentification, type Ranked } from './identify.functions'

const cand = (scientificName: string, confidence: number, localRecords: number | null, commonName = ''): Ranked => ({
  scientificName,
  commonName,
  confidence,
  howToTell: '',
  localRecords,
  adjusted: confidence * (localRecords == null ? 1 : localRecords === 0 ? 0.5 : localRecords < 5 ? 0.85 : 1),
})

const ai = (scientificName: string, confidence = 0.9) => ({
  isPlant: true,
  scientificName,
  commonName: '',
  family: 'Rhamnaceae',
  confidence,
  keyFeatures: ['glossy leaves'],
  reasoning: 'Leaves are glossy with smooth edges.',
  alternatives: [],
  photoTips: [],
  needsMorePhotos: false,
})

const run = (ranked: Ranked[], aiResult: ReturnType<typeof ai> | null, note = '') =>
  combineIdentification({ note }, ranked.sort((a, b) => b.adjusted - a.adjusted), ranked, aiResult, 'Connecticut, US')

describe('combineIdentification', () => {
  const buckthorns = () => [
    cand('Frangula alnus', 0.78, 4200, 'glossy buckthorn'),
    cand('Rhamnus cathartica', 0.12, 5100, 'common buckthorn'),
  ]

  it('keeps the plant-specific answer when the AI wrongly disagrees (the glossy buckthorn case)', () => {
    const r = run(buckthorns(), ai('Rhamnus cathartica'))!
    expect(r.scientificName).toBe('Frangula alnus')
    expect(r.agreement).toBe('disagree')
    expect(r.confidence).toBeLessThanOrEqual(0.6)
    expect(r.needsMorePhotos).toBe(true)
    expect(r.aiSecondOpinion?.scientificName).toBe('Rhamnus cathartica')
    expect(r.keyFeatures).toEqual([]) // never show the AI's reasoning for a different species
  })

  it('reports agreement and raises confidence when both agree', () => {
    const r = run(buckthorns(), ai('Frangula alnus'))!
    expect(r.agreement).toBe('agree')
    expect(r.confidence).toBeGreaterThan(0.78)
    expect(r.confidence).toBeLessThanOrEqual(0.97)
    expect(r.warnings).toEqual([])
  })

  it('flags a close call and adds the field marks that separate the two buckthorns', () => {
    const r = run([cand('Frangula alnus', 0.42, 4200), cand('Rhamnus cathartica', 0.38, 5100)], null)!
    expect(r.warnings.join(' ')).toMatch(/Close call/)
    expect(r.confidence).toBeLessThanOrEqual(0.7)
    expect(r.photoTips.join(' ')).toMatch(/toothed/)
  })

  it('pushes down a species iNaturalist has never recorded nearby and warns about it', () => {
    const ranked = [cand('Frangula alnus', 0.5, 0), cand('Rhamnus cathartica', 0.4, 5100)]
    const r = run(ranked, null)!
    expect(r.scientificName).toBe('Rhamnus cathartica')
  })

  it('warns when the top pick has no local records at all', () => {
    const r = run([cand('Frangula alnus', 0.9, 0)], null)!
    expect(r.warnings.join(' ')).toMatch(/no research-grade iNaturalist records/i)
  })

  it('falls back to the AI alone with low trust and says why', () => {
    const r = run([], ai('Frangula alnus', 0.95), 'Pl@ntNet returned an error (HTTP 429).')!
    expect(r.confidence).toBeLessThanOrEqual(0.6)
    expect(r.needsMorePhotos).toBe(true)
    expect(r.warnings.join(' ')).toMatch(/HTTP 429/)
  })

  it('returns null when nothing identified the plant', () => {
    expect(run([], null)).toBeNull()
  })
})
