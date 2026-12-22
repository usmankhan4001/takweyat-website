// node forms-worker/worker.test.mjs   (Turnstile and Resend are mocked; nothing is sent)
import assert from 'node:assert/strict';
import worker from './worker.js';

const sent = []; let verdict = { success: true, hostname: 'takweyat.org' };
globalThis.fetch = async (url, init) => {
  if (String(url).includes('siteverify')) return Response.json(verdict);
  sent.push(JSON.parse(init.body)); return new Response('{}');
};
let allowed = true;
const store = new Map();
const env = { RESEND_API_KEY: 'k', TURNSTILE_SECRET: 's', TO: 'team@example.org', LIMIT: { limit: async () => ({ success: allowed }) }, GUARD: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) } };
let n = 0; // each "good" submission is different, so the duplicate rule does not hide the others
const fresh = (o = {}) => ({ ...good, message: 'Hello ' + ++n, ...o });
const post = (body, { origin = 'https://takweyat.org', method = 'POST' } = {}) =>
  worker.fetch(new Request('https://forms.takweyat.org', { method, headers: { origin, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env);
const good = { form: 'contact', name: 'Amina', email: 'a@example.com', message: 'Hello', took: 9000, 'cf-turnstile-response': 'tok' };

const t = [
  ['valid submission sends team mail and auto-reply', async () => { sent.length = 0; assert.equal((await post(fresh())).status, 200); assert.equal(sent.length, 2); assert.ok(!JSON.stringify(sent[0]).includes('cf-turnstile')); }],
  ['no token: refused, nothing sent', async () => { sent.length = 0; const { 'cf-turnstile-response': _, ...x } = good; assert.equal((await post(x)).status, 403); assert.equal(sent.length, 0); }],
  ['failed token: refused, nothing sent', async () => { sent.length = 0; verdict = { success: false }; assert.equal((await post(good)).status, 403); assert.equal(sent.length, 0); verdict = { success: true, hostname: 'takweyat.org' }; }],
  ['token issued for another site: refused', async () => { verdict = { success: true, hostname: 'evil.example' }; assert.equal((await post(good)).status, 403); verdict = { success: true, hostname: 'takweyat.org' }; }],
  ['honeypot: looks fine, nothing sent', async () => { sent.length = 0; assert.equal((await post({ ...good, website: 'x' })).status, 200); assert.equal(sent.length, 0); }],
  ['wrong origin: refused', async () => assert.equal((await post(good, { origin: 'https://evil.example' })).status, 403)],
  ['GET: refused', async () => assert.equal((await post('', { method: 'GET' })).status, 403)],
  ['unknown form id: refused', async () => assert.equal((await post({ ...good, form: 'constructor' })).status, 400)],
  ['missing form id: refused', async () => { const { form: _, ...x } = good; assert.equal((await post(x)).status, 400); }],
  ['bad json / non-object: refused', async () => { assert.equal((await post('{nope')).status, 400); assert.equal((await post('[1]')).status, 400); assert.equal((await post('null')).status, 400); }],
  ['oversized field: dropped, nothing left to send', async () => { sent.length = 0; assert.equal((await post({ form: 'contact', message: 'x'.repeat(5001), 'cf-turnstile-response': 'tok' })).status, 400); }],
  ['non-string answers are ignored', async () => { sent.length = 0; assert.equal((await post({ form: 'contact', message: { a: 1 }, 'cf-turnstile-response': 'tok' })).status, 400); }],
  ['no valid email: team mail only, no auto-reply', async () => { sent.length = 0; assert.equal((await post(fresh({ email: 'nope' }))).status, 200); assert.equal(sent.length, 1); }],
  ['too fast or no timing: refused, nothing sent', async () => { sent.length = 0; assert.equal((await post(fresh({ took: 1500 }))).status, 400); const { took: _, ...x } = fresh(); assert.equal((await post(x)).status, 400); assert.equal(sent.length, 0); }],
  ['identical submission twice: second is dropped', async () => { sent.length = 0; const p = fresh({ email: 'dup@example.com' }); await post(p); const before = sent.length; assert.equal((await post(p)).status, 200); assert.equal(sent.length, before); }],
  ['same address again the same day: team mail, no second acknowledgement', async () => { sent.length = 0; await post(fresh({ email: 'once@example.com' })); assert.equal(sent.length, 2); sent.length = 0; await post(fresh({ email: 'ONCE@example.com' })); assert.equal(sent.length, 1); assert.deepEqual(sent[0].to, ['team@example.org']); }],
  ['daily cap: 429 and nothing sent', async () => { store.set(`n:${new Date().toISOString().slice(0, 10)}`, '100'); sent.length = 0; assert.equal((await post(fresh({ email: 'cap@example.com' }))).status, 429); assert.equal(sent.length, 0); store.clear(); }],
  ['rate limited: 429 before anything else', async () => { allowed = false; sent.length = 0; assert.equal((await post(fresh())).status, 429); assert.equal(sent.length, 0); allowed = true; }],
];
let bad = 0;
for (const [name, fn] of t) { try { await fn(); console.log('ok  ', name); } catch (e) { bad++; console.log('FAIL', name, e.message); } }
process.exitCode = bad ? 1 : 0; console.log(bad ? `${bad} failed` : 'all passed');
