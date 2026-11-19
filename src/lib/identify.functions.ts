import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { getJson, qs } from './inat'
import { compareMarks, fieldMarks } from './lookalikes'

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
  plantnetTop: Candidate[]
  warnings: string[]
  aiSecondOpinion?: Candidate
}

const stripPrefix = (data: string) => data.replace(/^data:image\/\w+;base64,/, '')
const binomial = (name: string) => name.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')

type PlantNetResult = { candidates: Candidate[]; note: string }

async function identifyWithPlantNet(images: z.infer<typeof input>['images']): Promise<PlantNetResult> {
  const key = process.env.PLANTNET_API_KEY || process.env.FLORA_API_KEY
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
            (c.localRecords == null ? '' : `, ${c.localRecords} research-grade iNaturalist records in the observer's area`),
        )
        .join('\n')}\nThese come from a plant-specific recognition model. Prefer one of them unless the photos clearly contradict it, and say which visible feature decides it. Do not invent features that are not visible.`
    : 'No other recognition service was available; identify from the photos alone.'
}

Method:
1. Look at every photo. Note leaf arrangement (alternate/opposite/whorled), leaf shape, margin, venation, compound vs simple, stem features (thorns, hairs, pith, bark), flowers, fruit, growth form.
2. Ignore background plants; focus on the plant centred in the photos.
3. Consider plants that actually occur in the observer's region and season, and common native look-alikes of invasive species (and vice versa).
4. Only claim high confidence when diagnostic features are clearly visible. If key features are missing, lower confidence and say which photo would settle it.

Respond with ONLY a JSON object, no markdown, matching:
{
  "isPlant": boolean,
  "scientificName": "Genus species",
  "commonName": string,
  "family": string,
  "confidence": number between 0 and 1,
  "keyFeatures": [short strings: the visible features that support the ID],
  "reasoning": "2-3 sentences",
  "alternatives": [{"scientificName": string, "commonName": string, "confidence": number, "howToTell": "the feature that separates it from your top answer"}] (up to 3),
  "photoTips": [specific extra shots that would raise certainty, empty if none needed],
  "needsMorePhotos": boolean
}`

async function identifyWithBotanist(
  images: z.infer<typeof input>['images'],
  region: string,
  plantnet: Candidate[],
) {
  const prompt = BOTANIST_PROMPT(region, images.map((i) => i.organ), plantnet)

  // Free option: use Groq (vision model) when no Anthropic key is configured.
  if (!process.env.ANTHROPIC_API_KEY && process.env.GROQ_API_KEY) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'qwen/qwen3.8-27b',
        max_tokens: 1500,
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
    if (!res.ok) throw new Error(`Groq HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
    const json = (await res.json()) as any
    const gtext: string = json.choices?.[0]?.message?.content ?? ''
    const gmatch = gtext.match(/\{[\s\S]*\}/)
    if (!gmatch) throw new Error('No JSON in Groq response')
    return aiSchema.parse(JSON.parse(gmatch[0]))
  }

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
  const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('No JSON in model response')
  return aiSchema.parse(JSON.parse(match[0]))
}

export type Ranked = Candidate & { adjusted: number }

/** Combine Pl@ntNet (main), iNaturalist local checks and the AI second opinion into one honest result. Pure, so it can be tested. */
export function combineIdentification(
  pn: { note: string },
  ranked: Ranked[],
  rankedCandidates: Candidate[],
  ai: z.infer<typeof aiSchema> | null,
  region: string,
): Identification | null {
  const warnings: string[] = []
  const genericTips = [
    'A close-up of one whole leaf (top side), then the underside.',
    'The twig showing buds and bark.',
    'Flowers or fruit, if present.',
  ]

  // ---- Case A: Pl@ntNet produced candidates
  if (ranked.length) {
    const top = ranked[0]
    const second = ranked[1]
    const aiAgrees = !!ai && ai.isPlant && binomial(ai.scientificName) === binomial(top.scientificName)
    const aiDisagrees = !!ai && ai.isPlant && !aiAgrees

    let confidence = Math.min(top.adjusted, 0.85)
    let agreement: Identification['agreement'] = 'single'
    if (aiAgrees && ai) {
      agreement = 'agree'
      confidence = Math.min(0.97, Math.max(confidence, 1 - (1 - confidence) * (1 - ai.confidence * 0.6)))
    } else if (aiDisagrees) {
      agreement = 'disagree'
      confidence = Math.min(confidence, 0.6)
      warnings.push(
        `The second-opinion model suggested ${ai!.scientificName} instead. Pl@ntNet is the main identifier, so treat this as unconfirmed.`,
      )
    }

    const closeCall = !!second && second.adjusted >= top.adjusted * 0.6
    if (closeCall) {
      confidence = Math.min(confidence, 0.7)
      warnings.push(`Close call between ${top.scientificName} and ${second.scientificName}.`)
    }
    if (top.localRecords === 0) {
      warnings.push(`There are no research-grade iNaturalist records of ${top.scientificName} in ${region || 'the selected area'}. Double-check this identification.`)
    }

    const alternatives: Candidate[] = ranked.slice(1, 4).map(({ adjusted: _a, ...c }) => ({
      ...c,
      howToTell: c.howToTell || fieldMarks(c.scientificName),
    }))
    let aiSecondOpinion: Candidate | undefined
    if (aiDisagrees && ai) {
      aiSecondOpinion = {
        scientificName: ai.scientificName,
        commonName: ai.commonName,
        confidence: ai.confidence,
        howToTell: ai.reasoning,
      }
    }

    const needsMorePhotos = confidence < 0.6 || aiDisagrees || closeCall
    const marks = closeCall ? compareMarks(top.scientificName, second.scientificName) : []
    return {
      isPlant: ai?.isPlant === false && top.confidence < 0.3 ? false : true,
      scientificName: top.scientificName,
      commonName: top.commonName,
      family: aiAgrees && ai ? ai.family : '',
      confidence,
      keyFeatures: aiAgrees && ai ? ai.keyFeatures : [],
      reasoning: aiAgrees && ai ? ai.reasoning : 'Identified by Pl@ntNet and checked against iNaturalist sightings in your area.',
      alternatives,
      photoTips: needsMorePhotos ? [...marks, ...(aiAgrees && ai ? ai.photoTips : []), ...genericTips].slice(0, 5) : aiAgrees && ai ? ai.photoTips : [],
      needsMorePhotos,
      engines: { plantnet: true, botanist: !!ai },
      agreement,
      plantnetTop: rankedCandidates,
      warnings,
      aiSecondOpinion,
    }
  }

  // ---- Case B: Pl@ntNet unavailable; only the second-opinion model answered (lowest trust)
  if (ai) {
    warnings.push(`${pn.note || 'Pl@ntNet gave no result.'} This answer comes from the AI model alone and is less reliable — confirm it before acting.`)
    return {
      ...ai,
      confidence: Math.min(ai.confidence, 0.6),
      needsMorePhotos: true,
      photoTips: ai.photoTips.length ? ai.photoTips : genericTips,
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
    const checked: Candidate[] = data.placeId
      ? await Promise.all(
          pn.candidates.map(async (c) => ({ ...c, localRecords: await localRecords(c.scientificName, data.placeId!) })),
        )
      : pn.candidates
    const ranked = checked
      .map((c) => ({ ...c, adjusted: c.confidence * prior(c.localRecords) }))
      .sort((x, y) => y.adjusted - x.adjusted)
    const rankedCandidates: Candidate[] = ranked.map(({ adjusted: _a, ...c }) => c)

    // The vision model is only a second opinion; it never overrides Pl@ntNet.
    let ai: z.infer<typeof aiSchema> | null = null
    let aiError = ''
    try {
      ai = await identifyWithBotanist(data.images, region, rankedCandidates)
    } catch (error) {
      console.error('Second-opinion model failed', error)
      aiError = error instanceof Error ? error.message.slice(0, 200) : 'unknown error'
    }

    const combined = combineIdentification(pn, ranked, rankedCandidates, ai, region)
    if (combined) return combined

    // ---- Case C: nothing worked
    const keys = [
      process.env.PLANTNET_API_KEY ? 'PlantNet key: set' : 'PlantNet key: MISSING',
      process.env.GROQ_API_KEY ? 'Groq key: set' : 'Groq key: missing',
      process.env.ANTHROPIC_API_KEY ? 'Anthropic key: set' : 'Anthropic key: missing',
    ].join(', ')
    throw new Error(`Identification is unavailable right now (${keys}; ${pn.note || 'Pl@ntNet: no result'}; AI error: ${aiError || 'none'}).`)
  })
