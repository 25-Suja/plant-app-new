import { useEffect, useState } from 'react'
import { ExternalLink, Loader2, Scale } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { loadLookAlikes, type LookAlike, type LookAlikeResult } from '@/lib/compare'

function Card({ item, main }: { item: LookAlike; main?: boolean }) {
  return (
    <article className={`w-64 shrink-0 rounded-xl border p-3 text-xs ${main ? 'border-leaf bg-[#eef4ea]' : 'bg-white'}`}>
      {main && <p className="mb-1 font-semibold uppercase tracking-wide text-leaf">This result</p>}
      {item.photo ? (
        <figure>
          <img src={item.photo.url} alt={item.name} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
          <figcaption className="mt-0.5 text-[10px] leading-tight text-muted-foreground">{item.photo.credit}</figcaption>
        </figure>
      ) : (
        <div className="grid aspect-square place-items-center rounded-lg bg-muted text-muted-foreground">No photo</div>
      )}
      <h4 className="mt-2 text-sm font-semibold italic">{item.name}</h4>
      {item.common && <p className="text-muted-foreground">{item.common}</p>}
      {!main && item.why.map((w) => (
        <p key={w} className="mt-1 rounded bg-secondary px-1.5 py-0.5 text-[11px] text-forest">{w}</p>
      ))}
      {typeof item.localRecords === 'number' && main && (
        <p className="mt-1 text-[11px] text-muted-foreground">{item.localRecords.toLocaleString()} records in this area</p>
      )}
      {item.curatedMarks && (
        <p className="mt-2 rounded-lg bg-amber-50 p-2 text-amber-900">
          <strong>Field marks:</strong> {item.curatedMarks}
        </p>
      )}
      <p className="mt-2 leading-relaxed">
        {item.description ?? <span className="text-muted-foreground">No written description found. Compare the photos.</span>}
      </p>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
        <a className="inline-flex items-center gap-1 underline" href={item.inatUrl} target="_blank" rel="noreferrer">
          Species page <ExternalLink className="size-3" />
        </a>
        {item.wikiUrl && (
          <a className="inline-flex items-center gap-1 underline" href={item.wikiUrl} target="_blank" rel="noreferrer">
            Wikipedia <ExternalLink className="size-3" />
          </a>
        )}
      </p>
    </article>
  )
}

export function LookAlikePanel({ scientificName, placeId }: { scientificName: string; placeId?: number }) {
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('loading')
  const [data, setData] = useState<LookAlikeResult | null>(null)
  const [error, setError] = useState('')

  const run = async () => {
    setState('loading')
    setError('')
    try {
      setData(await loadLookAlikes(scientificName, placeId))
      setState('done')
    } catch (e: any) {
      setError(e?.message || 'Could not load look-alikes.')
      setState('error')
    }
  }

  useEffect(() => {
    void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scientificName, placeId])

  return (
    <section className="rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Scale className="size-4" /> How to tell it apart from similar plants
          </h3>
          <p className="text-xs text-muted-foreground">
            Species people often confuse with this one, and its relatives{placeId ? ' recorded in your area' : ''}.
          </p>
        </div>
        {state === 'loading' && <Loader2 className="size-4 animate-spin" />}
        {state === 'error' && <Button type="button" size="sm" variant="outline" onClick={run}>Retry</Button>}
      </div>
      {state === 'error' && <p className="mt-2 text-xs text-danger">{error}</p>}
      {state === 'done' && data && (
        <>
          <div className="-mx-1 mt-3 flex gap-3 overflow-x-auto px-1 pb-2">
            <Card item={data.main} main />
            {data.others.map((o) => (
              <Card key={o.id} item={o} />
            ))}
          </div>
          {data.others.length === 0 && (
            <p className="text-xs text-muted-foreground">The plant database lists no close look-alikes for this plant.</p>
          )}
          <p className="mt-1 text-[11px] text-muted-foreground">
            Look-alikes come from community identifications{data.genus ? ` and other ${data.genus} species` : ''}; descriptions are quoted from
            Wikipedia (CC BY-SA) and are not always written as comparisons. Closely related species often need flowers, fruit or an
            expert to separate for certain.
          </p>
        </>
      )}
    </section>
  )
}
