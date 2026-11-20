// Matching iNaturalist place records to state/province polygons.
// Boundaries: Natural Earth 1:10m Admin 1 (public domain), simplified, in public/data/provinces.json.

import { norm } from './countries'

export type ProvinceProps = {
  adm1_code: string
  name: string
  name_alt?: string | null
  woe_name?: string | null
  gn_name?: string | null
  iso_a2: string
  admin: string
}
export type ProvinceCollection = {
  type: 'FeatureCollection'
  features: { type: 'Feature'; properties: ProvinceProps; geometry: any }[]
}

export type ProvinceIndex = {
  byIsoName: Map<string, string[]>
  byName: Map<string, string[]>
  info: Map<string, { name: string; country: string; iso: string }>
}

const GENERIC = /\b(province|state|region|prefecture|county|oblast|department|governorate|municipality|district|territory|emirate|canton|republic|autonomous|city of|of)\b/g

function variants(raw: string | null | undefined): string[] {
  if (!raw) return []
  const n = norm(raw)
  if (!n) return []
  const stripped = n.replace(GENERIC, ' ').replace(/\s+/g, ' ').trim()
  return stripped && stripped !== n ? [n, stripped] : [n]
}

function push(map: Map<string, string[]>, key: string, id: string) {
  const list = map.get(key)
  if (!list) map.set(key, [id])
  else if (!list.includes(id)) list.push(id)
}

export function buildProvinceIndex(fc: ProvinceCollection): ProvinceIndex {
  const byIsoName = new Map<string, string[]>()
  const byName = new Map<string, string[]>()
  const info = new Map<string, { name: string; country: string; iso: string }>()
  for (const f of fc.features) {
    const p = f.properties
    info.set(p.adm1_code, { name: p.name, country: p.admin, iso: p.iso_a2 })
    const names = [p.name, p.woe_name, p.gn_name, ...(p.name_alt ? p.name_alt.split('|') : [])]
    for (const raw of names) {
      for (const v of variants(raw)) {
        push(byIsoName, `${p.iso_a2}|${v}`, p.adm1_code)
        push(byName, v, p.adm1_code)
      }
    }
  }
  return { byIsoName, byName, info }
}

/** Province ids for an iNaturalist place name. With a country code the match is exact; without one it must be unique worldwide. */
export function matchProvince(name: string, iso: string | null, index: ProvinceIndex): string[] {
  for (const v of variants(name)) {
    if (iso) {
      const hit = index.byIsoName.get(`${iso.toUpperCase()}|${v}`)
      if (hit?.length) return hit
    } else {
      const hit = index.byName.get(v)
      if (hit?.length === 1) return hit
    }
  }
  return []
}
