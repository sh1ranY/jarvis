import fs from 'node:fs'
// Vectors made by tools/embed-examples.mjs with Qwen3-Embedding-0.6B.
export function vectors() {
  const v=JSON.parse(fs.readFileSync(new URL('./vectors.json',import.meta.url)))
  for (const k of ['titles','passages','pages','questions']) for (const id in v[k]) v[k][id]=new Int8Array(Uint8Array.from(Buffer.from(v[k][id],'base64')).buffer)
  return v
}
