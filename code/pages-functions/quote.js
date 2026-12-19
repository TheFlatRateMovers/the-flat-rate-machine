// Pages Function /api/quote — EMAIL-FIRST forwarding (staging 2026-12-18).
// Forwards to the quote-email Worker (native Email Service binding; no
// third-party form service, no Gmail password here). A lead is never lost
// to a single hung/failed hop:
//   - each attempt is time-boxed (AbortController), so a hung Worker
//     cannot hang the visitor's submit forever;
//   - one retry on network failure / 5xx, with the SAME payload (same
//     leadId), so a duplicate email dedupes by the [lead <id>] subject
//     instead of the lead being lost;
//   - total failure returns structured 502 JSON with the fallback
//     (phone + queue flag) the browser acts on — never an HTML error
//     page the form cannot read.
export async function onRequestPost(context) {
  const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const data = await context.request.json().catch(() => ({}));
    const clean = (v) => (typeof v === 'string' ? v.trim().slice(0, 4000) : '');
    if (clean(data.website)) return json({ ok: true });
    if (!clean(data.from) || !clean(data.to)) return json({ ok: false, error: 'From and To are required.' }, 400);
    const timeoutMs = Number(context.env && context.env.QUOTE_TIMEOUT_MS) || 12000;
    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const resp = await fetch('https://flat-rate-quote-email.ratemovers.workers.dev/', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data), signal: ctrl.signal,
        });
        const text = await resp.text();
        if (resp.status < 500 || attempt === 1) {
          return new Response(text, { status: resp.status, headers: { 'Content-Type': 'application/json' } });
        }
        lastStatus = resp.status; // 5xx: retry once, same leadId
      } catch (e) {
        lastStatus = 0; // network/timeout: retry once, same leadId
        if (attempt === 1) break;
      } finally {
        clearTimeout(timer);
      }
    }
    return json({
      ok: false, leadId: clean(data.leadId) || null, error: 'quote_email_unreachable',
      upstreamStatus: lastStatus || null,
      fallback: { phone: '+1-540-422-2153', queue: true },
    }, 502);
  } catch (e) {
    return json({ ok: false, error: String(e).slice(0, 500), fallback: { phone: '+1-540-422-2153', queue: true } }, 500);
  }
}
