// Makes the pictures shown when a page link is shared (public/media/og/*.jpg, 1200x630) and lists them in src/data/og.json.
// Titles are read from a running copy of the site, so run it again after renaming a page:  node tools/make_og.mjs http://127.0.0.1:4441
// shortcut: Chrome path is the Windows default; set CHROME to run it elsewhere.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
const base = process.argv[2] ?? 'http://127.0.0.1:4321';
const art = (n) => `art/pillar-${n}`;
// page path (slashes become "-") → background in public/media. Pages below these use their section's picture.
const pages = {
  home: 'photo-banners/team', about: 'photo-banners/truck', 'us-at-work': 'tiles/ramadan',
  'what-we-do': 'tiles/fighting-hunger',
  'what-we-do-education-and-youth': art('education'), 'what-we-do-hunger-and-spiritual-enrichment': art('hunger'), 'what-we-do-human-rights-and-justice': art('rights'),
  'what-we-do-disaster-and-climate': art('disaster'), 'what-we-do-healthcare-and-medical-security': art('health'),
  initiatives: 'photo-banners/rations', 'get-involved': 'photo-banners/truck', volunteer: 'photo-banners/team', 'take-action': 'tiles/disaster-relief', join: 'tiles/community-support', partner: 'photo-banners/rations',
  contact: 'banners/contact', 'free-legal-aid': 'banners/legal-aid', 'free-legal-aid-apply': 'banners/legal-aid',
  plans: 'banners/plans', 'plans-education': art('education'), 'plans-justice': art('rights'), whitepapers: 'banners/whitepapers',
  press: 'banners/press', 'press-enquiry': 'banners/press', 'media-kit': 'banners/press', 'stay-updated': 'banners/press',
  privacy: 'banners/about', terms: 'banners/about', accessibility: 'banners/about',
};
const data = (f, type) => `data:${type};base64,${fs.readFileSync(f).toString('base64')}`;
const fonts = `@font-face{font-family:G;src:url(${data('public/fonts/gloock-latin-400-normal.woff2', 'font/woff2')})}`;
const logo = data('public/logo-white.png', 'image/png');
const esc = (s) => s.replace(/</g, '&lt;');
const card = (title, bg) => `<!doctype html><meta charset="utf-8"><style>${fonts}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;overflow:hidden;position:relative;background:#0D1716 url(${data(`public/media/${bg}.jpg`, 'image/jpeg')}) center/cover}
div{position:absolute;inset:0;background:linear-gradient(to top,rgb(5 30 29/.94),rgb(5 30 29/.5) 48%,rgb(5 30 29/.12) 75%),linear-gradient(135deg,rgb(5 30 29/.75),transparent 45%)}
img{position:absolute;left:64px;top:52px;width:380px}h1{position:absolute;left:64px;right:120px;bottom:60px;font:400 ${title.length > 40 ? 62 : 80}px/1.08 G,serif;color:#fff;text-wrap:balance}
h1::before{content:"";display:block;width:96px;height:8px;background:#fff;margin-bottom:26px}</style><div></div><img src="${logo}"><h1>${esc(title)}</h1>`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'og-'));
const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9337', `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank']);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let target; for (let i = 0; i < 40 && !target; i++) { await wait(500); try { target = (await (await fetch('http://127.0.0.1:9337/json')).json()).find((p) => p.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); pend.get(m.id)?.(m.result); };
const send = (method, params = {}) => new Promise((r) => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
const { frameTree } = await send('Page.getFrameTree');
fs.mkdirSync('public/media/og', { recursive: true });
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
for (const [slug, bg] of Object.entries(pages)) {
  const nested = /^(what-we-do|plans|press|free-legal-aid)-(.+)$/.exec(slug);
  const url = slug === 'home' ? '/' : nested ? `/${nested[1]}/${nested[2]}/` : `/${slug}/`;
  const res = await fetch(base + url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const title = decode(/<title>([^<]*)<\/title>/.exec(await res.text())[1]).replace(/ \| Takweyat$/, '');
  await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: card(title, bg) });
  await send('Runtime.evaluate', { expression: `Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode()), new Promise(r => { const i = new Image(); i.src = getComputedStyle(document.body).backgroundImage.slice(5, -2); i.onload = r; })]).then(() => new Promise(r => setTimeout(r, 150)))`, awaitPromise: true });
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
  fs.writeFileSync(`public/media/og/${slug}.jpg`, Buffer.from(shot.data, 'base64'));
  console.log(slug, '—', title);
}
fs.writeFileSync('src/data/og.json', JSON.stringify(Object.keys(pages)) + '\n');
ws.close(); chrome.kill(); setTimeout(() => process.exit(0), 500);
