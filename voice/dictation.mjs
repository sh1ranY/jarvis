// Local-only, bounded PCM16. Never route a draft into voice turns, chat history or a task.
let busy = false;
export async function dictation(req, res, local, base, reply) {
  const fail = code => reply(res, code, { ok: false });
  if (!local) return fail(403);
  if (req.headers['content-type'] !== 'application/octet-stream') return fail(415);
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size % 2 || size < 8000 || size > 5760000) return fail(413);
  let target;
  try { target = new URL('/asr/dictation', base); } catch { return fail(503); }
  if (target.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) return fail(503);
  if (busy) return fail(429);
  busy = true;
  const abort = new AbortController();
  const cancel = () => abort.abort();
  res.once('close', cancel);
  req.setTimeout?.(12000, () => req.destroy());
  try {
    const chunks = [];
    let length = 0;
    for await (const data of req) {
      length += data.length;
      if (length > size) return fail(413);
      chunks.push(data);
    }
    if (length !== size) return fail(400);
    req.setTimeout?.(0);
    const response = await fetch(target, {
      method:'POST', body: Buffer.concat(chunks), redirect:'error', headers:{'content-type':'application/octet-stream'},
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(90000)])
    });
    if (!response.ok) return fail(response.status === 429 ? 429 : 503);
    const result = await response.json();
    if (!result.ok || typeof result.text !== 'string' || !Array.isArray(result.hints)) return fail(503);
    reply(res, 200, {ok:true, text:result.text, hints:result.hints});
  } catch {
    if (!res.destroyed && !res.headersSent) fail(503);
  } finally {
    res.off('close', cancel);
    busy = false;
  }
}
