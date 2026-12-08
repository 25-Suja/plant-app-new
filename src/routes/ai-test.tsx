import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'

import { PageBanner, SectionCard } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { testInvasive, type ModelReport } from '@/lib/aitest.functions'

export const Route = createFileRoute('/ai-test')({
  head: () => ({ meta: [{ title: 'AI invasive test · GlowBots' }] }),
  component: AiTest,
})

const DEFAULT_PLANTS = ['Euonymus alatus (burning bush)', 'Persicaria perfoliata (mile-a-minute vine)', 'Alliaria petiolata (garlic mustard)', 'Frangula alnus (glossy buckthorn)', 'Acer saccharum (sugar maple)', 'Quercus alba (white oak)']
// What the test list should show if the models are right (my own knowledge, check it against your state's official list).
const EXPECTED: Record<string, string> = { 'Euonymus alatus': 'yes', 'Persicaria perfoliata': 'yes', 'Alliaria petiolata': 'yes', 'Frangula alnus': 'yes', 'Acer saccharum': 'no', 'Quercus alba': 'no' }

function AiTest() {
  const [region, setRegion] = useState('Connecticut, US')
  const [text, setText] = useState(DEFAULT_PLANTS.join('\n'))
  const [reports, setReports] = useState<ModelReport[] | null>(null)
  const [noKeys, setNoKeys] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async () => {
    setBusy(true)
    setError('')
    setReports(null)
    try {
      const plants = text.split('\n').map((s) => s.trim()).filter(Boolean)
      const r = await testInvasive({ data: { plants, region } })
      setReports(r.reports)
      setNoKeys(r.noKeys)
    } catch (e: any) {
      setError(e?.message || 'The test failed.')
    } finally {
      setBusy(false)
    }
  }

  const plants = text.split('\n').map((s) => s.trim()).filter(Boolean)
  const find = (r: ModelReport, plant: string) => {
    const key = plant.split('(')[0].trim().toLowerCase()
    return r.answers.find((a) => a.plant.toLowerCase().includes(key) || key.includes(a.plant.split('(')[0].trim().toLowerCase()))
  }

  return (
    <div className="pb-14">
      <PageBanner title="AI invasive-plant test" subtitle="Give the AI models a list of plants and see what each says for a region." />
      <div className="mx-auto mt-6 grid max-w-content gap-5 px-4">
        <SectionCard title="Test setup">
          <label className="text-sm font-medium">Region</label>
          <Input value={region} onChange={(e) => setRegion(e.target.value)} className="mb-3 text-base" />
          <label className="text-sm font-medium">Plants (one per line, up to 12)</label>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} className="mb-3 w-full rounded-md border p-2 text-sm" />
          <Button onClick={run} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Ask the AI</Button>
          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        </SectionCard>

        {noKeys && <p className="text-sm">No AI key is set (GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY), so there is nothing to ask.</p>}
        {reports?.map((r) => (
          <SectionCard key={r.model} title={r.model}>
            {r.error ? (
              <p className="text-sm text-danger">Error: {r.error}</p>
            ) : (
              <ul className="grid gap-2 text-sm">
                {plants.map((p) => {
                  const a = find(r, p)
                  const exp = EXPECTED[p.split('(')[0].trim()]
                  return (
                    <li key={p} className="rounded-lg border p-2">
                      <div className="flex justify-between gap-2">
                        <span>{p}</span>
                        <strong className={a?.answer === 'yes' ? 'text-danger' : a?.answer === 'no' ? 'text-leaf' : 'text-muted-foreground'}>{(a?.answer ?? 'no answer').toUpperCase()}</strong>
                      </div>
                      {a?.note && <p className="text-xs text-muted-foreground">{a.note}</p>}
                      {exp && a && <p className="text-[11px]">{exp === a.answer ? '✓ matches' : a.answer === 'unsure' ? 'unsure (not wrong)' : '✗ differs from'} my expectation ({exp}) for Connecticut</p>}
                    </li>
                  )
                })}
              </ul>
            )}
          </SectionCard>
        ))}
        <p className="text-xs text-muted-foreground">AI answers come from the model's memory, not from an official list. The expectations shown are from general knowledge; check any disagreement against your state's official invasive-plant list.</p>
      </div>
    </div>
  )
}
