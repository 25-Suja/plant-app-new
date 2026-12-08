import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const input = z.object({
  plants: z.array(z.string().min(2).max(120)).min(1).max(12),
  region: z.string().min(2).max(120),
})

export type AiAnswer = { plant: string; answer: 'yes' | 'no' | 'unsure'; note: string }
export type ModelReport = { model: string; answers: AiAnswer[]; error?: string }

const PROMPT = (plants: string[], region: string) => `You are an expert botanist. For each plant below, say whether it is considered invasive, regulated or banned in this region: ${region}.
Answer "yes" only if you are sure, "no" only if you are sure it is NOT, otherwise "unsure". Give a short basis (which list or why); leave it empty if unsure. Do not guess.

Plants:
${plants.map((p, i) => `${i + 1}. ${p}`).join('\n')}

Respond with ONLY JSON, no markdown: {"results":[{"plant":"name as given","answer":"yes|no|unsure","note":"short basis"}]}`

const parse = (text: string): AiAnswer[] => {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('no JSON in the response')
  const arr = JSON.parse(m[0]).results
  if (!Array.isArray(arr)) throw new Error('unexpected response shape')
  return arr.map((r: any) => ({
    plant: String(r.plant ?? ''),
    answer: ['yes', 'no', 'unsure'].includes(String(r.answer).toLowerCase()) ? (String(r.answer).toLowerCase() as AiAnswer['answer']) : 'unsure',
    note: String(r.note ?? ''),
  }))
}

async function gemini(prompt: string) {
  const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()
  const model = (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim()
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 1500, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(40000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`)
  const j = (await res.json()) as any
  return (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('')
}

async function groq(prompt: string) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.GROQ_API_KEY!.trim()}` },
    body: JSON.stringify({ model: 'qwen/qwen3.8-27b', max_tokens: 700, temperature: 0, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(40000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`)
  return (((await res.json()) as any).choices?.[0]?.message?.content ?? '') as string
}

async function claude(prompt: string) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const m = await new Anthropic().messages.create({ model: 'claude-sonnet-5-5', max_tokens: 1200, messages: [{ role: 'user', content: prompt }] })
  return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
}

export const testInvasive = createServerFn({ method: 'POST' })
  .validator(input)
  .handler(async ({ data }): Promise<{ reports: ModelReport[]; noKeys: boolean }> => {
    const prompt = PROMPT(data.plants, data.region)
    const jobs: { model: string; run: () => Promise<string> }[] = []
    if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) jobs.push({ model: 'Gemini', run: () => gemini(prompt) })
    if (process.env.GROQ_API_KEY) jobs.push({ model: 'Groq', run: () => groq(prompt) })
    if (process.env.ANTHROPIC_API_KEY) jobs.push({ model: 'Claude', run: () => claude(prompt) })
    const settled = await Promise.allSettled(jobs.map((j) => j.run()))
    const reports: ModelReport[] = settled.map((r, i) => {
      if (r.status === 'rejected') return { model: jobs[i].model, answers: [], error: r.reason instanceof Error ? r.reason.message : 'failed' }
      try {
        return { model: jobs[i].model, answers: parse(r.value) }
      } catch (e: any) {
        return { model: jobs[i].model, answers: [], error: e?.message || 'could not read the answer' }
      }
    })
    return { reports, noKeys: jobs.length === 0 }
  })
