import type { FastifyInstance, FastifyReply } from 'fastify';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { slugSalon, uuid } from './ctx';
import { sys } from './db';
import { env } from './env';
import { notFound, publicUrl } from './http';
import { redis } from './kv';
import { salonBySlug, THEMES, type Salon } from './salon';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const YEAR = 'public, max-age=31536000, immutable';

/** The salon's app icon: its logo on a plain tile, or its initials on its colour. */
async function icon(salon: { id: string; name: string; theme: string; logo_media: string | null }, size: number) {
  const key = `salon:icon:${salon.id}`;
  const hit = await redis?.hgetBuffer(key, String(size)).catch(() => null);
  if (hit) return hit;
  const color = THEMES[salon.theme] ?? THEMES.ruby!;
  const [logo] = salon.logo_media ? await sys`select bytes from media where id = ${salon.logo_media} and salon_id = ${salon.id}` : [];
  let png: Buffer;
  if (logo) {
    const inner = Math.round(size * 0.78);
    const fg = await sharp(logo.bytes).resize(inner, inner, { fit: 'inside' }).toBuffer();
    png = await sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } }).composite([{ input: fg }]).png().toBuffer();
  } else {
    const initials = salon.name.split(/[^\p{L}\p{N}]+/u).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    png = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="${color}"/>
      <text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${size * 0.4}" fill="#fff">${esc(initials)}</text></svg>`)).png().toBuffer();
  }
  redis?.multi().hset(key, String(size), png).expire(key, 86400).exec().catch(() => {});
  return png;
}
const PLATFORM = { id: 'platform', name: 'S', theme: 'ruby', logo_media: null };

export async function pageRoutes(app: FastifyInstance) {
  const dist = resolve(env.APP_DIST);
  const built = existsSync(join(dist, 'index.html'));
  const shell = built ? readFileSync(join(dist, 'index.html'), 'utf8') : '<!doctype html><title>App not built</title><!--head-->';

  // Lets the phone fetch the customer screens and the salon's data together with the main script, not after it.
  const assets = join(dist, 'assets');
  const needed = new Set(built ? readdirSync(assets).filter((f) => /^(customer|auth|install)-[\w-]+\.js$/.test(f)) : []);
  // A Set also visits what is added while looping, so this follows imports of imports.
  for (const f of needed) for (const m of readFileSync(join(assets, f), 'utf8').matchAll(/(?:from|import)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)) if (!m[1]!.startsWith('index-')) needed.add(m[1]!);
  const early = [...needed].map((f) => `<link rel="modulepreload" href="/assets/${f}">`).join('');

  const page = (reply: FastifyReply, h: { extra?: string; title: string; description: string; manifest: string; icon: string; color: string; image?: string; url: string; index: boolean; status?: number }) =>
    reply.code(h.status ?? 200).type('text/html').header('cache-control', 'no-cache').send(shell.replace('<!--head-->', `<title>${esc(h.title)}</title>
<meta name="description" content="${esc(h.description)}"><link rel="manifest" href="${h.manifest}"><link rel="icon" href="${h.icon}"><link rel="apple-touch-icon" href="${h.icon}">
<meta name="theme-color" content="${h.color}"><meta name="apple-mobile-web-app-title" content="${esc(h.title)}">
<meta property="og:title" content="${esc(h.title)}"><meta property="og:description" content="${esc(h.description)}"><meta property="og:url" content="${h.url}"><meta property="og:image" content="${h.image ?? publicUrl(h.icon)}">${h.index ? '' : '<meta name="robots" content="noindex">'}${h.extra ?? ''}`));
  const platformPage = (reply: FastifyReply, area: '' | 'owner' | 'admin', status?: number) => page(reply, {
    title: area === 'owner' ? 'Salon Desk' : area === 'admin' ? 'Salon Admin' : 'Salon Desk: run your salon from your phone', description: 'Bookings, billing, staff, WhatsApp follow-ups and your own customer app.',
    manifest: `/${area || 'owner'}/manifest.webmanifest`, icon: '/icon-192.png', color: '#1b1420', url: publicUrl(area ? `/${area}/` : '/'), index: !area && !status, status,
  });
  const manifest = (id: string, name: string, color: string, iconBase: string, shortcuts: object[] = []) => ({
    id, name, short_name: name.length > 14 ? name.split(' ').slice(0, 2).join(' ').slice(0, 14) : name, start_url: `${id}?from=app`, scope: id, display: 'standalone', orientation: 'portrait',
    background_color: '#ffffff', theme_color: color, lang: 'en-IN', shortcuts,
    icons: [192, 512].flatMap((s) => ['any', 'maskable'].map((purpose) => ({ src: `${iconBase}icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose }))),
  });
  const sendIcon = async (reply: FastifyReply, s: Parameters<typeof icon>[0], size: string) => {
    const n = [192, 512].includes(Number(size)) ? Number(size) : 192;
    return reply.type('image/png').header('cache-control', 'public, max-age=3600').send(await icon(s, n));
  };

  app.get('/icon-:size(^\\d+).png', async (req, reply) => sendIcon(reply, PLATFORM, (req.params as any).size));
  for (const area of ['owner', 'admin'] as const)
    app.get(`/${area}/manifest.webmanifest`, async (_r, reply) => reply.type('application/manifest+json').send(manifest(`/${area}/`, area === 'owner' ? 'Salon Desk' : 'Salon Admin', '#1b1420', '/')));

  app.get('/s/:slug/manifest.webmanifest', async (req, reply) => {
    const s = await slugSalon(req);
    const base = `/s/${s.slug}/`;
    return reply.type('application/manifest+json').send(manifest(base, s.name, THEMES[s.theme] ?? '#b3123f', base, [
      { name: 'Book a visit', url: `${base}book`, icons: [{ src: `${base}icon-192.png`, sizes: '192x192' }] },
      { name: 'My bookings', url: `${base}bookings`, icons: [{ src: `${base}icon-192.png`, sizes: '192x192' }] },
    ]));
  });
  app.get('/s/:slug/icon-:size(^\\d+).png', async (req, reply) => sendIcon(reply, await slugSalon(req), (req.params as any).size));
  app.get('/s/:slug/qr.svg', async (req, reply) => {
    const s = await slugSalon(req);
    return reply.type('image/svg+xml').send(await QRCode.toString(publicUrl(`/s/${s.slug}/?src=qr`), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
  });
  app.get('/s/:slug/qr.png', async (req, reply) => {
    const s = await slugSalon(req);
    return reply.type('image/png').header('content-disposition', `attachment; filename="${s.slug}-qr.png"`).send(await QRCode.toBuffer(publicUrl(`/s/${s.slug}/?src=qr`), { width: 1200, margin: 2, errorCorrectionLevel: 'M' }));
  });

  app.get('/media/:file', async (req, reply) => {
    const m = /^([0-9a-f-]{36})(-s)?\.webp$/.exec((req.params as any).file);
    if (!m || !uuid.safeParse(m[1]).success) throw notFound('Photo');
    const [r] = m[2] ? await sys`select thumb b from media where id = ${m[1]!}` : await sys`select bytes b from media where id = ${m[1]!}`;
    if (!r) throw notFound('Photo');
    return reply.type('image/webp').header('cache-control', YEAR).send(r.b);
  });

  const salonPage = async (slug: string, reply: FastifyReply) => {
    let s: Salon;
    try {
      s = await salonBySlug(slug);
    } catch {
      return platformPage(reply, '', 404);
    }
    const base = `/s/${s.slug}/`;
    return page(reply, { title: s.name, description: s.tagline || `Book your visit at ${s.name}${s.city ? `, ${s.city}` : ''}.`, manifest: `${base}manifest.webmanifest`, icon: `${base}icon-192.png`,
      color: THEMES[s.theme] ?? '#b3123f', image: s.cover_media ? publicUrl(`/media/${s.cover_media}.webp`) : undefined, url: publicUrl(base), index: true,
      extra: `${early}<link rel="preload" as="fetch" href="/api/s/${s.slug}" crossorigin><link rel="preload" as="fetch" href="/api/me" crossorigin>` });
  };
  app.get('/s/:slug', async (req, reply) => {
    const i = req.url.indexOf('?');
    return reply.redirect(`/s/${encodeURIComponent((req.params as any).slug)}/${i < 0 ? '' : req.url.slice(i)}`, 301);
  });
  app.get('/s/:slug/*', async (req, reply) => salonPage((req.params as any).slug, reply));
  app.get('/robots.txt', async (_r, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /api/\nDisallow: /owner/\nDisallow: /admin/\n'));

  if (built) await app.register(fastifyStatic, {
    root: dist, index: false, wildcard: false, preCompressed: true, cacheControl: false,
    setHeaders: (res, path) => void res.header('cache-control', /[\\/]assets[\\/]/.test(path) ? YEAR : 'no-cache'),
  });
  app.get('/', async (_r, reply) => platformPage(reply, ''));
  app.setNotFoundHandler(async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (req.method !== 'GET' || path.startsWith('/api') || path.startsWith('/assets') || /\.\w+$/.test(path)) return reply.code(404).send({ error: 'Not found' });
    if (path === '/owner' || path === '/admin') return reply.redirect(`${path}/`);
    return platformPage(reply, path.startsWith('/owner/') ? 'owner' : path.startsWith('/admin/') ? 'admin' : '');
  });
}
