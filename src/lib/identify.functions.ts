import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { getJson, qs } from './inat'
import { countInBox, localTotal, matchName, placeBox, type BBox } from './gbif'
import { compareMarks, fieldMarks, groupOf, sameTaxon } from './lookalikes'

// Multi-photo, two-engine plant identification.
// 1. Pl@ntNet (when PLANTNET_API_KEY is set) proposes ranked candidates using
//    every photo and the plant organ each one shows.
// 2. A vision model acts as a field botanist: it inspects the same photos,
//    weighs the Pl@ntNet candidates and the user's region, and returns the
//    final answer with look-alikes and the features that separate them.

const ORGANS = ['leaf', 'flower', 'fruit', 'bark', 'habit', 'auto'] as const
export type Organ = (typeof ORGANS)[number]

const input = z.object({
  images: z
    .array(
      z.object({
        // data URL or bare base64 JPEG, client resizes to ≤1600px
        data: z.string().min(100).max(3_500_000),
        organ: z.enum(ORGANS),
      }),
    )
    .min(1)
    .max(5),
  region: z.string().max(200).optional(),
  // iNaturalist place id of the selected area, used to check which species really occur there.
  placeId: z.number().int().positive().optional(),
})

// Models occasionally answer 85 instead of 0.85.
const confidence = z.preprocess(
  (v) => (typeof v === 'number' && v > 1 ? v / 100 : v),
  z.number().min(0).max(1),
)

const candidateSchema = z.object({
  scientificName: z.string(),
  commonName: z.string().optional().default(''),
  confidence,
  howToTell: z.string().optional().default(''),
  localRecords: z.number().nullable().optional(),
  gbifRecords: z.number().nullable().optional(),
  gbifName: z.string().optional(),
})

const aiSchema = z.object({
  isPlant: z.boolean(),
  scientificName: z.string(),
  commonName: z.string().optional().default(''),
  family: z.string().optional().default(''),
  confidence,
  keyFeatures: z.array(z.string()).default([]),
  reasoning: z.string().default(''),
  alternatives: z.array(candidateSchema).default([]),
  photoTips: z.array(z.string()).default([]),
  needsMorePhotos: z.boolean().default(false),
  invasiveInRegion: z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase() : v), z.enum(['yes', 'no', 'unsure'])).catch('unsure').default('unsure'),
  invasiveNote: z.string().default(''),
})

export type Candidate = z.infer<typeof candidateSchema>
export type Identification = {
  isPlant: boolean
  scientificName: string
  commonName: string
  family: string
  confidence: number
  keyFeatures: string[]
  reasoning: string
  alternatives: Candidate[]
  photoTips: string[]
  needsMorePhotos: boolean
  engines: { plantnet: boolean; botanist: boolean }
  agreement: 'agree' | 'disagree' | 'single'
  /** The AI botanist's own view on whether the plant is invasive in the observer's region (NOT an official list). */
  aiInvasive?: { answer: 'yes' | 'no' | 'unsure'; note: string }
  plantnetTop: Candidate[]
  warnings: string[]
  aiSecondOpinion?: Candidate
  /** Shown when the plant belongs to a group that cannot be separated reliably from photos (e.g. dodders). */
  groupNote?: {
    title: string
    text: string
    marks: { name: string; text: string }[]
    sources: { label: string; url: string }[]
  }
}

const stripPrefix = (data: string) => data.replace(/^data:image\/\w+;base64,/, '')
const binomial = (name: string) => name.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')

type PlantNetResult = { candidates: Candidate[]; note: string }

async function identifyWithPlantNet(images: z.infer<typeof input>['images']): Promise<PlantNetResult> {
  const key = (process.env.PLANTNET_API_KEY || process.env.FLORA_API_KEY || '').trim().replace(/^['"]|['"]$/g, '')
  if (!key) return { candidates: [], note: 'Pl@ntNet is not configured (PLANTNET_API_KEY missing).' }
  const form = new FormData()
  images.forEach((img, i) => {
    const bytes = Buffer.from(stripPrefix(img.data), 'base64')
    form.append('images', new Blob([bytes], { type: 'image/jpeg' }), `plant-${i}.jpg`)
    form.append('organs', img.organ === 'habit' ? 'auto' : img.organ)
  })
  const url = new URL('https://my-api.plantnet.org/v2/identify/all')
  url.searchParams.set('api-key', key)
  url.searchParams.set('nb-results', '6')
  url.searchParams.set('include-related-images', 'false')
  try {
    const res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(25000) })
    if (res.status === 404) return { candidates: [], note: 'Pl@ntNet could not match this plant.' }
    if (res.status === 401 || res.status === 403)
      return { candidates: [], note: `Pl@ntNet rejected the API key (HTTP ${res.status}). Check PLANTNET_API_KEY.` }
    if (res.status === 429) return { candidates: [], note: 'Pl@ntNet daily limit reached (HTTP 429).' }
    if (!res.ok) return { candidates: [], note: `Pl@ntNet returned an error (HTTP ${res.status}).` }
    const json = (await res.json()) as any
    const candidates: Candidate[] = (json.results ?? []).slice(0, 6).map((r: any) => ({
      scientificName: r.species?.scientificNameWithoutAuthor ?? r.species?.scientificName ?? 'Unknown',
      commonName: r.species?.commonNames?.[0] ?? '',
      confidence: Number(r.score) || 0,
      howToTell: '',
    }))
    return { candidates, note: candidates.length ? '' : 'Pl@ntNet returned no matches.' }
  } catch {
    return { candidates: [], note: 'Pl@ntNet did not respond in time.' }
  }
}

/** Research-grade iNaturalist observations of this species inside the selected area (null if it could not be checked). */
async function localRecords(name: string, placeId: number): Promise<number | null> {
  try {
    const api = 'https://api.inaturalist.org/v1'
    const t = await getJson(`${api}/taxa?${qs({ q: name, rank: 'species', per_page: 5 })}`, 0)
    const hit = (t.results ?? []).find(
      (r: any) => binomial(r.name ?? '') === binomial(name) || binomial(r.matched_term ?? '') === binomial(name),
    )
    if (!hit?.id) return null
    const o = await getJson(
      `${api}/observations?${qs({ taxon_id: hit.id, place_id: placeId, quality_grade: 'research', per_page: 0 })}`,
      0,
    )
    return typeof o.total_results === 'number' ? o.total_results : null
  } catch {
    return null
  }
}

// A species with no research-grade sightings in the area is less likely; one seen often is more likely.
const prior = (n: number | null | undefined) => (n == null ? 1 : n === 0 ? 0.5 : n < 5 ? 0.85 : 1)

const BOTANIST_PROMPT = (region: string, organs: string[], plantnet: Candidate[]) => `You are an expert field botanist helping volunteers identify plants, especially invasive plants, from phone photos taken in the field (often in shaded woodland with uneven light, partial views, and cluttered backgrounds).

Photos provided: ${organs.map((o, i) => `#${i + 1} = ${o}`).join(', ')}.
Observer's region: ${region || 'not specified'}.
${
  plantnet.length
    ? `A visual-recognition service (Pl@ntNet) proposed these candidates with scores:\n${plantnet
        .map(
          (c) =>
            `- ${c.scientificName}${c.commonName ? ` (${c.commonName})` : ''}: ${(c.confidence * 100).toFixed(1)}%` +
            (localTotal(c.localRecords, c.gbifRecords) == null ? '' : `, ${localTotal(c.localRecords, c.gbifRecords)} recorded sightings in the observer's area`),
        )
        .join('\n')}\nThese come from a plant-specific recognition model. Prefer one of them unless the photos clearly contradict it, and say which visible feature decides it. Do not invent features that are not visible.`
    : 'No other recognition service was available; identify from the photos alone.'
}

Method:
1. Look at every photo. Note leaf arrangement (alternate/opposite/whorled), leaf shape, margin, venation, compound vs simple, stem features (thorns, hairs, pith, bark), flowers, fruit, growth form.
2. Ignore background plants; focus on the plant centred in the photos.
3. Consider plants that actually occur in the observer's region and season, and common native look-alikes of invasive species (and vice versa).
4. For groups that cannot be separated without flowers or fruit (for example dodders, Cuscuta), answer at genus level as "Genus sp." unless mature flowers or capsules are clearly visible. Never guess a species from stem color alone.
5. Only claim high confidence when diagnostic features are clearly visible. If key features are missing, lower confidence and say which photo would settle it.

Respond with ONLY a JSON object, no markdown, matching:
{
  "isPlant": boolean,
  "scientificName": "Genus species",
  "commonName": string,
  "family": string,
  "confidence": number between 0 and 1,
  "keyFeatures": [up to 4 short strings: the visible features that support the ID],
  "reasoning": "one short sentence",
  "alternatives": [{"scientificName": string, "commonName": string, "confidence": number, "howToTell": "short"}] (up to 2),
  "photoTips": [up to 2 short strings, empty if none needed],
  "needsMorePhotos": boolean,
  "invasiveInRegion": "yes" | "no" | "unsure" (is this species considered invasive, regulated or banned in the observer's region? Say "yes" only if you are sure, "no" only if you are sure it is not, otherwise "unsure"),
  "invasiveNote": "short basis for that answer, e.g. which list or why; empty if unsure"
}`

type AiResult = z.infer<typeof aiSchema>
const parseAi = (text: string, who: string): AiResult => {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) throw new Error(`${who}: no JSON in response`)
  return aiSchema.parse(JSON.parse(match[0]))
}

async function askGroq(images: z.infer<typeof input>['images'], prompt: string): Promise<AiResult> {
  const callGroq = (maxTokens: number) =>
    fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.GROQ_API_KEY!.trim()}` },
      body: JSON.stringify({
        model: 'qwen/qwen3.8-27b',
        max_tokens: maxTokens,
        messages: [
          {
            role: 'user',
            content: [
              ...images.slice(0, 3).map((img) => ({
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${stripPrefix(img.data)}` },
              })),
              { type: 'text', text: prompt },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(40000),
    })
  let res = await callGroq(600)
  if (res.status === 429) {
    // Free accounts have a small output-tokens-per-minute cap: retry once within the stated limit.
    const body = await res.text()
    const limit = Number(body.match(/Limit (\d+)/)?.[1] ?? 0)
    if (/output tokens/i.test(body) && limit >= 250) res = await callGroq(Math.floor(limit * 0.7))
    else throw new Error(`Groq rate limit (HTTP 429): ${body.slice(0, 160)}`)
  }
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = (await res.json()) as any
  return parseAi(json.choices?.[0]?.message?.content ?? '', 'Groq')
}

async function askGemini(images: z.infer<typeof input>['images'], prompt: string): Promise<AiResult> {
  const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()
  const model = (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim()
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            ...images.map((img) => ({ inlineData: { mimeType: 'image/jpeg', data: stripPrefix(img.data) } })),
            { text: prompt },
          ],
        },
      ],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1200, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(40000),
  })
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = (await res.json()) as any
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('')
  return parseAi(text, 'Gemini')
}

async function askAnthropic(images: z.infer<typeof input>['images'], prompt: string): Promise<AiResult> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const anthropic = new Anthropic()
  const message = await anthropic.messages.create({
    model: 'claude-sonnet-5-5',
    max_tokens: 1500,
    messages: [
      {
        role: 'user',
        content: [
          ...images.map((img) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: stripPrefix(img.data) },
          })),
          { type: 'text' as const, text: prompt },
        ],
      },
    ],
  })
  return parseAi(message.content.map((b) => (b.type === 'text' ? b.text : '')).join(''), 'Claude')
}

/** Ask every AI model that has a key, in parallel. Each is only an opinion; failures are reported, not fatal. */
async function askModels(images: z.infer<typeof input>['images'], region: string, candidates: Candidate[]) {
  const prompt = BOTANIST_PROMPT(region, images.map((i) => i.organ), candidates)
  const jobs: { name: string; run: Promise<AiResult> }[] = []
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) jobs.push({ name: 'Gemini', run: askGemini(images, prompt) })
  if (process.env.GROQ_API_KEY) jobs.push({ name: 'Groq', run: askGroq(images, prompt) })
  if (process.env.ANTHROPIC_API_KEY) jobs.push({ name: 'Claude', run: askAnthropic(images, prompt) })
  const settled = await Promise.allSettled(jobs.map((j) => j.run))
  const results: AiResult[] = []
  const errors: string[] = []
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') results.push(r.value)
    else errors.push(`${jobs[i].name}: ${r.reason instanceof Error ? r.reason.message.slice(0, 160) : 'failed'}`)
  })
  return { results, errors, asked: jobs.map((j) => j.name) }
}

export type Ranked = Candidate & { adjusted: number }

const VOTE_BONUS = 0.1

/** Combine Pl@ntNet (main), iNaturalist local checks and the AI opinions into one honest result. Pure, so it can be tested. */
export function combineIdentification(
  pn: { note: string },
  ranked: Ranked[],
  rankedCandidates: Candidate[],
  ais: AiResult[],
  region: string,
): Identification | null {
  const warnings: string[] = []
  const genericTips = [
    'A close-up of one whole leaf (top side), then the underside.',
    'The twig showing buds and bark.',
    'Flowers or fruit, if present.',
  ]
  const plantAis = ais.filter((a) => a.isPlant)

  // ---- Case A: Pl@ntNet produced candidates. AI models may only vote among them.
  if (ranked.length) {
    const voted = ranked
      .map((c) => ({
        ...c,
        adjusted: c.adjusted + VOTE_BONUS * plantAis.filter((a) => sameTaxon(a.scientificName, c.scientificName)).length,
      }))
      .sort((x, y) => y.adjusted - x.adjusted)
    const top = voted[0]
    const second = voted[1]
    const agreeing = plantAis.filter((a) => sameTaxon(a.scientificName, top.scientificName))
    const dissenting = plantAis.filter((a) => !sameTaxon(a.scientificName, top.scientificName))
    const aiAgrees = agreeing.length > 0 && agreeing.length >= dissenting.length
    const aiDisagrees = dissenting.length > 0 && !aiAgrees
    const bestAgree = agreeing.sort((x, y) => y.confidence - x.confidence)[0]

    let confidence = Math.min(ranked.find((c) => binomial(c.scientificName) === binomial(top.scientificName))?.adjusted ?? top.adjusted, 0.85)
    let agreement: Identification['agreement'] = 'single'
    if (aiAgrees && bestAgree) {
      agreement = 'agree'
      const extra = agreeing.length > 1 ? 0.75 : 0.6
      confidence = Math.min(0.97, Math.max(confidence, 1 - (1 - confidence) * (1 - bestAgree.confidence * extra)))
      if (dissenting.length) warnings.push(`${dissenting.length} AI model(s) suggested a different species: ${[...new Set(dissenting.map((d) => d.scientificName))].join(', ')}.`)
    } else if (aiDisagrees) {
      agreement = 'disagree'
      confidence = Math.min(confidence, 0.6)
      warnings.push(
        `The AI model(s) suggested ${[...new Set(dissenting.map((d) => d.scientificName))].join(', ')} instead. Pl@ntNet is the main identifier, so treat this as unconfirmed.`,
      )
    }

    const sameGroup = !!second && !!groupOf(top.scientificName) && groupOf(top.scientificName) === groupOf(second.scientificName)
    const closeCall = !!second && !sameGroup && second.adjusted >= top.adjusted * 0.6
    if (closeCall) {
      confidence = Math.min(confidence, 0.7)
      warnings.push(`Close call between ${top.scientificName} and ${second.scientificName}.`)
    }
    if (localTotal(top.localRecords, top.gbifRecords) === 0) {
      warnings.push(`There are no research-grade or GBIF records of ${top.scientificName} in ${region || 'the selected area'}. Double-check this identification.`)
    }

    const alternatives: Candidate[] = voted.slice(1, 4).map(({ adjusted: _a, ...c }) => ({
      ...c,
      howToTell: c.howToTell || fieldMarks(c.scientificName),
    }))
    let aiSecondOpinion: Candidate | undefined
    if (aiDisagrees) {
      const d = dissenting[0]
      aiSecondOpinion = { scientificName: d.scientificName, commonName: d.commonName, confidence: d.confidence, howToTell: d.reasoning }
    }

    // Plants that photos cannot separate to species (dodders): be explicit about what is known and what is needed.
    const group = groupOf(top.scientificName)
    let groupNote: Identification['groupNote']
    if (group?.speciesNeedsFlowers) {
      const inGroup = voted.filter((c) => groupOf(c.scientificName)?.genus === group.genus)
      const share = Math.round((inGroup.reduce((n, c) => n + c.adjusted, 0) / voted.reduce((n, c) => n + c.adjusted, 0)) * 100)
      confidence = Math.min(confidence, 0.5)
      groupNote = {
        title: `${group.label}: sure of the group, not the species`,
        text: `${share}% of the evidence points to ${group.label}. ${group.summary}`,
        marks: [...new Set([top.scientificName, ...inGroup.map((c) => c.scientificName), ...Object.keys(group.species)])]
          .map((n) => ({ name: n, text: fieldMarks(n) }))
          .filter((m) => m.text)
          .slice(0, 4)
          .map((m) => ({ name: m.name, text: m.text })),
        sources: group.sources,
      }
    }

    const needsMorePhotos = confidence < 0.6 || aiDisagrees || closeCall || !!groupNote
    const marks = groupNote ? group!.evidenceTips : closeCall ? compareMarks(top.scientificName, second.scientificName) : []
    return {
      isPlant: plantAis.length === 0 && ais.length > 0 && top.confidence < 0.3 ? false : true,
      scientificName: top.scientificName,
      commonName: top.commonName,
      family: bestAgree ? bestAgree.family : '',
      confidence,
      keyFeatures: bestAgree ? bestAgree.keyFeatures : [],
      reasoning: bestAgree ? bestAgree.reasoning : 'Identified by Pl@ntNet and checked against recorded sightings in your area.',
      alternatives,
      photoTips: needsMorePhotos ? [...marks, ...(bestAgree ? bestAgree.photoTips : []), ...genericTips].slice(0, 5) : bestAgree ? bestAgree.photoTips : [],
      needsMorePhotos,
      engines: { plantnet: true, botanist: ais.length > 0 },
      agreement,
      plantnetTop: rankedCandidates,
      warnings,
      aiSecondOpinion,
      groupNote,
    }
  }

  // ---- Case B: Pl@ntNet unavailable; only AI models answered (lowest trust)
  if (plantAis.length || ais.length) {
    const best = [...(plantAis.length ? plantAis : ais)].sort((x, y) => y.confidence - x.confidence)[0]
    const sameSpecies = plantAis.filter((a) => binomial(a.scientificName) === binomial(best.scientificName)).length
    warnings.push(
      `${pn.note || 'Pl@ntNet gave no result.'} This answer comes from AI models alone and is less reliable — confirm it before acting.` +
        (plantAis.length > 1 && sameSpecies < plantAis.length ? ' The AI models did not all agree.' : ''),
    )
    return {
      ...best,
      confidence: Math.min(best.confidence, sameSpecies > 1 ? 0.7 : 0.6),
      needsMorePhotos: true,
      photoTips: best.photoTips.length ? best.photoTips : genericTips,
      engines: { plantnet: false, botanist: true },
      agreement: 'single',
      plantnetTop: [],
      warnings,
    }
  }
  return null
}

export const identifyPlant = createServerFn({ method: 'POST' })
  .validator(input)
  .handler(async ({ data }): Promise<Identification> => {
    const region = data.region ?? ''
    const pn = await identifyWithPlantNet(data.images)

    // Check every Pl@ntNet candidate against what iNaturalist users have really recorded in the selected area.
    const box = data.placeId ? await placeBox(data.placeId) : null
    const checked: Candidate[] = data.placeId
      ? await Promise.all(
          pn.candidates.map(async (c) => {
            const [inat, gb] = await Promise.all([
              localRecords(c.scientificName, data.placeId!),
              box ? matchName(c.scientificName).then(async (m) => (m ? { m, n: await countInBox(m.key, box as BBox) } : null)) : Promise.resolve(null),
            ])
            return {
              ...c,
              localRecords: inat,
              gbifRecords: gb?.n ?? null,
              gbifName: gb?.m.synonym ? gb.m.acceptedName : undefined,
            }
          }),
        )
      : pn.candidates
    const ranked = checked
      .map((c) => ({ ...c, adjusted: c.confidence * prior(localTotal(c.localRecords, c.gbifRecords)) }))
      .sort((x, y) => y.adjusted - x.adjusted)
    const rankedCandidates: Candidate[] = ranked.map(({ adjusted: _a, ...c }) => c)

    // AI models are only opinions; they can vote among Pl@ntNet's candidates but never replace them.
    const { results: ais, errors: aiErrors, asked } = await askModels(data.images, region, rankedCandidates)
    const aiError = asked.length ? aiErrors.join(' | ') || 'none' : 'no AI key set (GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY)'

    const combined = combineIdentification(pn, ranked, rankedCandidates, ais, region)
    if (combined) {
      // Use an AI opinion about invasiveness only if that model identified the SAME species as the final result.
      const same = ais.filter((a) => a.isPlant && binomial(a.scientificName) === binomial(combined.scientificName))
      const yes = same.find((a) => a.invasiveInRegion === 'yes')
      const no = same.find((a) => a.invasiveInRegion === 'no')
      if (yes && !no) combined.aiInvasive = { answer: 'yes', note: yes.invasiveNote }
      else if (no && !yes) combined.aiInvasive = { answer: 'no', note: no.invasiveNote }
      else if (same.length) combined.aiInvasive = { answer: 'unsure', note: '' }
      return combined
    }

    // ---- Case C: nothing worked
    const keys = [
      process.env.PLANTNET_API_KEY ? 'PlantNet key: set' : 'PlantNet key: MISSING',
      process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY ? 'Gemini key: set' : 'Gemini key: missing',
      process.env.GROQ_API_KEY ? 'Groq key: set' : 'Groq key: missing',
      process.env.ANTHROPIC_API_KEY ? 'Anthropic key: set' : 'Anthropic key: missing',
    ].join(', ')
    throw new Error(`Identification is unavailable right now (${keys}; ${pn.note || 'Pl@ntNet: no result'}; AI errors: ${aiError}).`)
  })
