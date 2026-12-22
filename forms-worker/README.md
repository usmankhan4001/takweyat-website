# Forms Worker (`takweyat-forms` at forms.takweyat.org)

`worker.js` is the code running on Cloudflare. It emails each submission to the team and sends the person an acknowledgement through Resend.

Spam protection, in the order the Worker applies it:
1. Origin must be takweyat.org (a script can fake this, so it is only a first filter).
2. Rate limit per IP (`LIMIT` binding, 5 per minute).
3. Hidden `website` field filled in: dropped quietly.
4. **Cloudflare Turnstile token must verify** (`TURNSTILE_SECRET`), issued on takweyat.org. Nothing is emailed without it.
5. Form id must be one of the six known forms; answers must be short plain-text strings.

Bindings: `RESEND_API_KEY` and `TURNSTILE_SECRET` (secret text), `TO` (plain text, the team inbox), `LIMIT` (ratelimit, optional). The Turnstile site key is public and lives in `src/data/site.ts` (`turnstileKey`); the widget is "Takweyat forms" in the Cloudflare dashboard under Turnstile.

Test (nothing is sent): `node forms-worker/worker.test.mjs`

Deploy: upload `worker.js` as a module to the `takweyat-forms` script and keep the existing bindings. Deploy the website change first (it sends the token), then the Worker (it requires it).
