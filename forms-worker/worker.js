// Takweyat form relay: emails each submission to the team and sends the submitter an acknowledgement, via Resend.
// Every submission must carry a Cloudflare Turnstile token (checked below), so scripts that merely fake the Origin header get nothing sent.
// Bindings: RESEND_API_KEY and TURNSTILE_SECRET (secrets), TO (team inbox), LIMIT (rate limit) and GUARD (KV, daily cap and dedupe), both optional. Deploy notes: forms-worker/README.md
const ORIGINS = ['https://takweyat.org', 'https://www.takweyat.org'];
const FROM = 'Takweyat <contact@takweyat.org>';
const MIN_MS = 4000; // shortest plausible time from opening a form to sending it
const MAX_PER_DAY = 100; // submissions per day, all forms together; far above real use
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const REPLY = {
  'legal-aid': ['We have received your application', 'Thank you for trusting us with this. Your application for free legal aid has reached our team. It is private and confidential. A member of our legal team will review it and contact you.'],
  volunteer: ['Thank you for offering your time', 'We have received your details. Takweyat runs on the expertise and time of its members, and we will be in touch about where you can help most.'],
  partner: ['We have received your proposal', 'Thank you for reaching out. Our team will read your proposal and reply to this address.'],
  press: ['We have received your enquiry', 'Thank you. Our team will reply to this address as soon as we can.'],
  updates: ['You are on the list', 'Thank you. We will only write when there is something worth reading.'],
  contact: ['We have received your message', 'Thank you for writing to Takweyat. We will respond soon.'],
};
const send = (env, body) => fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

// true only when Cloudflare says the token is fresh, unused and was issued on one of our own pages
async function human(token, ip, env) {
  if (typeof token !== 'string' || !token || token.length > 2048 || !env.TURNSTILE_SECRET) return false;
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET); body.set('response', token); if (ip) body.set('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body }).then((x) => x.json()).catch(() => null);
  return !!r?.success && ORIGINS.some((o) => o === `https://${r.hostname}`);
}

export default { async fetch(req, env) {
  const origin = req.headers.get('origin') || '';
  const cors = { 'access-control-allow-origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', vary: 'origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST' || !ORIGINS.includes(origin)) return new Response('Not allowed', { status: 403, headers: cors });
  const ip = req.headers.get('cf-connecting-ip') || '';
  if (env.LIMIT && !(await env.LIMIT.limit({ key: ip || 'none' })).success) return new Response('Too many requests', { status: 429, headers: cors });
  if (Number(req.headers.get('content-length')) > 30000) return new Response('Bad request', { status: 413, headers: cors });
  let d; try { d = await req.json(); } catch { return new Response('Bad request', { status: 400, headers: cors }); }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return new Response('Bad request', { status: 400, headers: cors });
  if (d.website) return new Response('ok', { headers: cors }); // honeypot: pretend success so the bot learns nothing
  if (!(d.took >= MIN_MS)) return new Response('Too fast', { status: 400, headers: cors }); // people need seconds to answer; scripts do not
  if (!(await human(d['cf-turnstile-response'], ip, env))) return new Response('Verification failed', { status: 403, headers: cors });
  const { form, ...rest } = d; delete rest.website; delete rest.took; delete rest['cf-turnstile-response'];
  if (!Object.hasOwn(REPLY, form)) return new Response('Bad request', { status: 400, headers: cors });
  // only short plain-text answers under sane field names
  const rows = Object.entries(rest).filter(([k, v]) => /^[\w-]{1,40}$/.test(k) && typeof v === 'string' && v.length <= 5000 && v.trim()).slice(0, 30);
  if (!rows.length || JSON.stringify(rows).length > 20000) return new Response('Bad request', { status: 400, headers: cors });
  const email = typeof rest.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rest.email.trim()) && rest.email.length <= 200 ? rest.email.trim() : undefined;
  // Keeps Resend spend bounded even if something gets past the checks above (GUARD is a KV namespace, optional).
  let ack = !!email;
  if (env.GUARD) {
    const day = new Date().toISOString().slice(0, 10);
    const sent = Number(await env.GUARD.get(`n:${day}`)) || 0;
    if (sent >= MAX_PER_DAY) return new Response('Too many requests', { status: 429, headers: cors });
    const sig = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form + JSON.stringify(rows))))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    if (await env.GUARD.get(`d:${sig}`)) return new Response('ok', { headers: cors }); // identical submission already sent today
    await Promise.all([env.GUARD.put(`n:${day}`, String(sent + 1), { expirationTtl: 172800 }), env.GUARD.put(`d:${sig}`, '1', { expirationTtl: 86400 })]);
    if (ack) { // one acknowledgement per address per day, so nobody can use us to mail a stranger repeatedly
      const k = `a:${email.toLowerCase()}`;
      if (await env.GUARD.get(k)) ack = false; else await env.GUARD.put(k, '1', { expirationTtl: 86400 });
    }
  }
  const table = rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#555;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('');
  const r = await send(env, { from: 'Takweyat Website <contact@takweyat.org>', to: [env.TO], reply_to: email, subject: `New ${form} submission`, html: `<table style="font:15px sans-serif">${table}</table>`, text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') });
  if (!r.ok) return new Response('Send failed', { status: 502, headers: cors });
  if (ack) { // acknowledgement is best effort: the team already has the submission
    const [subject, line] = REPLY[form];
    const name = typeof rest.name === 'string' && rest.name.trim() ? `Dear ${esc(rest.name.trim().slice(0, 80))},` : 'Hello,';
    await send(env, { from: FROM, to: [email], reply_to: 'contact@takweyat.org', subject, html: `<div style="font:16px/1.6 sans-serif;color:#222;max-width:520px"><p>${name}</p><p>${line}</p><p>Takweyat International Organization<br><a href="https://takweyat.org">takweyat.org</a></p></div>`, text: `${name.replace(/<[^>]+>/g, '')}\n\n${line}\n\nTakweyat International Organization\nhttps://takweyat.org` }).catch(() => {});
  }
  return new Response('ok', { headers: cors });
} };
