// Flat Rate Movers — quote-email Worker, EMAIL-FIRST (staging 2026-12-18).
// Henry's rule: a lead is never lost. Order of operations:
//   1. Email Henry FIRST (up to 3 attempts). This is the lead.
//   2. Only after the email succeeds, best-effort KV backup IF a LEAD_KV
//      binding exists (waitUntil; a KV failure — e.g. the free-tier
//      1,000 writes/day cap — can never fail or delay the lead).
//   3. If every email attempt fails, return 502 with a structured
//      fallback (mailto carrying the full lead + phone + queue flag) so
//      the browser keeps the lead queued on-device and shows the Email
//      button. Never return ok:true for a lead that was not emailed
//      (honeypot excepted, by design).
// Every lead carries a leadId (client-supplied or generated here) in the
// subject and body, so retries and the walkthrough-link follow-up email
// dedupe/thread against the original instead of looking like new leads.
const RETRY_DELAYS_MS = [250, 750];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    try {
      const data = await request.json().catch(() => ({}));
      // 'None noted' is display wording produced at render time, never data:
      // if it arrives in a payload (older cached page, mailto fallback), it is empty.
      const clean = (v) => {
        if (typeof v !== 'string') return '';
        const t = v.trim().slice(0, 4000);
        return t === 'None noted' ? '' : t;
      };
      if (clean(data.website)) return Response.json({ ok: true });
      const leadId = /^[A-Za-z0-9-]{8,64}$/.test(clean(data.leadId))
        ? clean(data.leadId)
        : 'lead-' + Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
      const from = clean(data.from); const to = clean(data.to);
      if (!from || !to) return Response.json({ ok: false, leadId, error: 'From and To are required.' }, { status: 400 });
      // Mandatory contact fields: no client, cached page, or direct POST can
      // produce a lead the company cannot reply to.
      const name = clean(data.name); const phone = clean(data.phone); const email = clean(data.email);
      if (!name || !phone || !email) return Response.json({ ok: false, leadId, error: 'Name, phone, and email are required.' }, { status: 400 });
      const v = (k) => clean(data[k]) || '—';
      const detailed = data.mode === 'detailed';
      const followUp = data.followUp === true;
      const lines = [
        'FLAT RATE QUOTE REQUEST — The Flat Rate Movers',
        'Lead ID: ' + leadId,
        ...(followUp ? ['FOLLOW-UP for the lead above (walkthrough link / added detail) — same lead, not a new request.'] : []),
        'Form: ' + (detailed ? 'Detailed Project' : 'Quick Quote (Short)'),
        'From: ' + from,
        'To: ' + to,
        "What's moving: " + v('moving'),
        'Type: ' + v('type'),
        'Heavy / high-value: ' + (clean(data.heavy) || 'None noted'),
      ];
      // Never drop data a visitor actually entered, in either mode.
      // Detailed mode always lists the full set (with — for blanks); Short mode
      // adds a section only for fields that carry a real supplied value, so a
      // bare Short quote stays short and never shows defaults as if entered.
      const contactFields = [
        ['name', 'Contact name: '],
        ['phone', 'Phone: '],
        ['email', 'Email: '],
        ['reach', 'Best way to reach: '],
        ['project', 'Project type: '],
      ];
      const detailFields = [
        ['fromFull', 'From (full city/ZIP): '],
        ['toFull', 'To (full city/ZIP): '],
        ['date', 'Preferred date: '],
        ['dateEnd', 'Date range end: '],
        ['flex', 'Timing: '],
        ['size', 'Rooms / facility size: '],
        ['heavyList', 'Heavy & sensitive items: '],
        ['heavyWeight', 'Weight, if known: '],
        ['heavyDims', 'Dimensions, if known: '],
        ['originAccess', 'Access at origin: '],
        ['destAccess', 'Access at destination: '],
        ['services', 'Services needed: '],
        ['notes', 'Project notes / inventory: '],
      ];
      const render = (pair) => pair[1] + v(pair[0]);
      const supplied = (pair) => clean(data[pair[0]]) !== '';
      if (detailed) {
        lines.push('--- DETAILED PROJECT ---', ...contactFields.map(render), ...detailFields.map(render));
      } else {
        const contact = contactFields.filter(supplied);
        if (contact.length) lines.push('--- CONTACT (supplied) ---', ...contact.map(render));
        const detail = detailFields.filter(supplied);
        if (detail.length) lines.push('--- DETAIL SUPPLIED ---', ...detail.map(render));
      }
      const wt = (data.walkthrough && typeof data.walkthrough === 'object') ? data.walkthrough : null;
      if (wt && wt.requested) {
        lines.push('--- VIDEO WALKTHROUGH ---');
        if (wt.url) {
          lines.push('Walkthrough requested: yes', 'Room code: ' + clean(wt.code), 'Room link: ' + clean(wt.url));
        } else if (wt.pending) {
          // Email-first: the lead is emailed before the KV-backed survey
          // room is created, so a KV cap can never hold the lead hostage.
          // The room link follows in a follow-up email with this Lead ID,
          // or the company calls the client to arrange one.
          lines.push('Walkthrough requested: yes (room link follows in a follow-up email with this Lead ID — if none arrives, call the client to arrange one)');
        } else {
          lines.push('Walkthrough requested: yes (room link could not be created — call the client to arrange one)');
        }
      }
      const visitorEmail = clean(data.email);
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(visitorEmail);
      const subject = (followUp ? 'Walkthrough Link — Flat Rate Quote Request' : 'Flat Rate Quote Request')
        + ' — The Flat Rate Movers [lead ' + leadId + ']';
      const text = lines.join('\n');

      // 1) EMAIL FIRST, with retries. The lead exists once this lands.
      let result = null; let lastErr = null; let attempts = 0;
      for (let i = 0; i <= RETRY_DELAYS_MS.length; i++) {
        attempts++;
        try {
          result = await env.EMAIL.send({
            from: { email: 'quotes@theflatratemovers.com', name: 'The Flat Rate Movers' },
            to: { email: 'ratemovers@gmail.com', name: 'The Flat Rate Movers' },
            ...(isEmail ? { replyTo: visitorEmail } : {}),
            subject,
            text,
          });
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          if (i < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[i]);
        }
      }
      if (lastErr) {
        // 3) Never lose it silently: structured fallback the browser acts
        // on (on-device queue + mailto button carrying the full lead).
        const mailto = 'mailto:ratemovers@gmail.com?subject=' + encodeURIComponent(subject)
          + '&body=' + encodeURIComponent(text.slice(0, 1800));
        return Response.json({
          ok: false, leadId, attempts, error: 'email_send_failed',
          code: lastErr.code || null,
          fallback: { mailto, phone: '+1-540-422-2153', queue: true },
        }, { status: 502 });
      }

      // 2) Optional KV backup AFTER the email, off the response path.
      // No binding today = no KV writes at all on the quote path.
      if (typeof env.LEAD_KV !== 'undefined' && env.LEAD_KV) {
        const backup = env.LEAD_KV.put(
          'lead:' + leadId + (followUp ? ':followup:' + Date.now() : ''),
          JSON.stringify({ leadId, followUp, receivedAt: new Date().toISOString(), subject, text }),
          { expirationTtl: 90 * 24 * 3600 },
        ).catch(() => {}); // KV cap/outage must never surface as a lead failure
        if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(backup);
      }
      return Response.json({ ok: true, leadId, attempts, messageId: result.messageId || null });
    } catch (e) {
      return Response.json({ ok: false, error: String(e.message || e).slice(0, 500), code: e.code || null, fallback: { phone: '+1-540-422-2153', queue: true } }, { status: 500 });
    }
  }
};
