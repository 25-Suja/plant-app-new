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
  invasiveInRegion: 'unsure' as const,
  invasiveNote: '',
})

const runMany = (ranked: Ranked[], list: ReturnType<typeof ai>[]) =>
  combineIdentification({ note: '' }, ranked.sort((a, b) => b.adjusted - a.adjusted), ranked, list, 'Connecticut, US')

const run = (ranked: Ranked[], aiResult: ReturnType<typeof ai> | null, note = '') =>
  combineIdentification({ note }, ranked.sort((a, b) => b.adjusted - a.adjusted), ranked, aiResult ? [aiResult] : [], 'Connecticut, US')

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

  it('pushes down a species the plant database has never recorded nearby and warns about it', () => {
    const ranked = [cand('Frangula alnus', 0.5, 0), cand('Rhamnus cathartica', 0.4, 5100)]
    const r = run(ranked, null)!
    expect(r.scientificName).toBe('Rhamnus cathartica')
  })

  it('warns when the top pick has no local records at all', () => {
    const r = run([cand('Frangula alnus', 0.9, 0)], null)!
    expect(r.warnings.join(' ')).toMatch(/no research-grade or GBIF records/i)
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

  it('lets two AI models break a close call, but only among Pl@ntNet candidates', () => {
    const ranked = [cand('Frangula alnus', 0.4, 4200), cand('Rhamnus cathartica', 0.38, 5100)]
    const r = runMany(ranked, [ai('Rhamnus cathartica', 0.8), ai('Rhamnus cathartica', 0.8)])!
    expect(r.scientificName).toBe('Rhamnus cathartica')
  })

  it('never promotes a species Pl@ntNet did not propose, even if every AI says so', () => {
    const r = runMany([cand('Frangula alnus', 0.7, 4200)], [ai('Ailanthus altissima'), ai('Ailanthus altissima')])!
    expect(r.scientificName).toBe('Frangula alnus')
    expect(r.agreement).toBe('disagree')
  })

  it('uses several AI models together when Pl@ntNet is unavailable', () => {
    const r = runMany([], [ai('Frangula alnus', 0.9), ai('Frangula alnus', 0.8)])!
    expect(r.scientificName).toBe('Frangula alnus')
    expect(r.confidence).toBeLessThanOrEqual(0.7)
    expect(r.engines.plantnet).toBe(false)
  })
})

describe('look-alike groups (dodders)', () => {
  const dodders = () => [
    cand('Cuscuta campestris', 0.45, 3, 'field dodder'),
    cand('Cuscuta gronovii', 0.3, 800, 'swamp dodder'),
    cand('Cuscuta japonica', 0.1, 0, 'Japanese dodder'),
  ]

  it('says it is a dodder but not which species, and lists the real differences', () => {
    const r = run(dodders(), null)!
    expect(r.groupNote?.title).toMatch(/Dodder/)
    expect(r.groupNote?.text).toMatch(/devil's guts/i)
    expect(r.confidence).toBeLessThanOrEqual(0.5)
    expect(r.needsMorePhotos).toBe(true)
    expect(r.groupNote?.marks.length).toBeGreaterThanOrEqual(3)
    expect(r.groupNote?.marks.map((m) => m.text).join(' ')).toMatch(/spaghetti/)
    expect(r.groupNote?.sources.length).toBeGreaterThan(0)
    expect(r.photoTips.join(' ')).toMatch(/flowers/)
  })

  it('does not call a normal species-level pick a "close call" inside the dodder group', () => {
    const r = run(dodders(), null)!
    expect(r.warnings.join(' ')).not.toMatch(/Close call/)
  })

  it('treats an AI genus-level answer ("Cuscuta sp.") as agreeing with a dodder pick', () => {
    const r = run(dodders(), ai('Cuscuta sp.'))!
    expect(r.agreement).toBe('agree')
    expect(r.scientificName).toBe('Cuscuta campestris')
  })

  it('adds no group note for ordinary plants', () => {
    expect(run([cand('Frangula alnus', 0.8, 4200)], null)!.groupNote).toBeUndefined()
  })
})
