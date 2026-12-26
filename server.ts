import express from 'express';
import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { CURATED_QUOTES } from './src/data/curatedQuotes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const USER_AGENT = 'RadioWebQuotes/1.0 (https://archive.org; web-audio-sampler)';

const MEDIA_ALLOWED_HOSTS = new Set([
  'archive.org',
  'images-assets.nasa.gov',
  'images-api.nasa.gov',
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'librivox.org',
  'www.archive.org',
  'www.librivox.org',
]);

function isAllowedMediaHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (MEDIA_ALLOWED_HOSTS.has(host)) return true;
  if (host.endsWith('.archive.org') || host.endsWith('.us.archive.org')) return true;
  if (host.endsWith('.librivox.org')) return true;
  return false;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) return true;
    if (low.startsWith('::ffff:')) {
      return isPrivateIp(low.slice(7));
    }
    return false;
  }
  return true;
}

async function assertPublicHttpUrl(rawUrl: string, requireMediaAllowlist = false): Promise<URL> {
  if (!rawUrl || rawUrl.length > 1024) {
    throw new Error('Invalid URL length');
  }
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL protocol');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Disallowed local host');
  }
  if (requireMediaAllowlist && !isAllowedMediaHost(host)) {
    throw new Error('Host not in media allowlist');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Disallowed private IP');
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error('Host resolves to disallowed IP');
  }
  return parsed;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 10000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!response.ok) {
      throw new Error(`Upstream returned HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 10000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!response.ok) {
      throw new Error(`Upstream returned HTTP ${response.status}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

const searchCache = new Map<string, { expires: number; data: unknown }>();
function getCached(key: string): unknown | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    searchCache.delete(key);
    return null;
  }
  return entry.data;
}
function setCached(key: string, data: unknown, ttlMs = 120_000) {
  if (searchCache.size > 200) searchCache.clear();
  searchCache.set(key, { expires: Date.now() + ttlMs, data });
}

function buildApp() {
  const app = express();
  app.disable('x-powered-by');

  // 1. Curated quote banks (Political, Movie, Cosmos & NASA)
  app.get('/api/quotes/curated', (_req, res) => {
    res.json({ items: CURATED_QUOTES });
  });

  // 2. Live multi-archive search (Internet Archive, NASA, Wikimedia Commons, LibriVox)
  app.get('/api/quotes/search', async (req, res) => {
    const source = String(req.query.source || 'archive').trim();
    const q = String(req.query.q || '').trim().slice(0, 120);
    if (!q) {
      res.status(400).json({ error: 'Search query is required' });
      return;
    }

    const cacheKey = `${source}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      if (source === 'archive') {
        const query = `mediatype:movies AND format:MPEG4 AND (${q})`;
        const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier,title,year,creator,description&sort[]=downloads+desc&rows=12&output=json`;
        const data = (await fetchJsonWithTimeout(url)) as {
          response?: { docs?: Array<{ identifier: string; title?: string; year?: string | number; creator?: string; description?: string }> };
        };
        const docs = data.response?.docs || [];
        const dedupeById = <T extends { id: string }>(list: T[]) =>
          Array.from(new Map(list.map((item) => [item.id, item])).values());
        const items = dedupeById(
          docs.map((d) => ({
            id: `ia-${d.identifier}`,
            source: 'archive' as const,
            externalId: d.identifier,
            title: String(d.title || d.identifier),
            speaker: Array.isArray(d.creator) ? d.creator[0] : String(d.creator || 'Internet Archive'),
            year: d.year ? String(d.year) : '',
            quoteText: typeof d.description === 'string' ? d.description.replace(/<[^>]+>/g, '').slice(0, 180) : 'Public-domain Internet Archive video',
            startSec: 0,
            mediaType: 'video' as const,
            thumbnailUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
            pageUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
          }))
        );
        const payload = { items };
        setCached(cacheKey, payload);
        res.json(payload);
        return;
      }

      if (source === 'nasa') {
        const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(q)}&media_type=video,audio&page_size=12`;
        const data = (await fetchJsonWithTimeout(url)) as {
          collection?: {
            items?: Array<{
              data?: Array<{ nasa_id?: string; title?: string; date_created?: string; media_type?: string; description?: string; center?: string }>;
              links?: Array<{ href?: string; rel?: string }>;
            }>;
          };
        };
        const rawItems = data.collection?.items || [];
        const items = Array.from(
          new Map(
            rawItems
              .map((entry) => {
                const meta = entry.data?.[0];
                if (!meta?.nasa_id) return null;
                const thumb = entry.links?.find((l) => l.rel === 'preview')?.href;
                return {
                  id: `nasa-${meta.nasa_id}`,
                  source: 'nasa' as const,
                  externalId: meta.nasa_id,
                  title: meta.title || meta.nasa_id,
                  speaker: meta.center ? `NASA ${meta.center}` : 'NASA Archive',
                  year: meta.date_created ? meta.date_created.slice(0, 4) : '',
                  quoteText: (meta.description || 'NASA mission archive recording').slice(0, 180),
                  startSec: 0,
                  mediaType: meta.media_type === 'audio' ? ('audio' as const) : ('video' as const),
                  thumbnailUrl: thumb,
                  pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`,
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null)
              .map((x) => [x.id, x] as const)
          ).values()
        );
        const payload = { items };
        setCached(cacheKey, payload);
        res.json(payload);
        return;
      }

      if (source === 'wikimedia') {
        const searchFiles = async (srQuery: string): Promise<string[]> => {
          const searchUrl = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(srQuery)}&srnamespace=6&srlimit=12&format=json`;
          let searchData = (await fetchJsonWithTimeout(searchUrl)) as {
            error?: { code?: string; info?: string };
            query?: { search?: Array<{ title?: string }> };
          };
          if (searchData.error?.code === 'cirrussearch-too-busy-error') {
            await new Promise((r) => setTimeout(r, 750));
            searchData = (await fetchJsonWithTimeout(searchUrl)) as typeof searchData;
          }
          if (searchData.error) {
            throw new Error(searchData.error.info || 'Wikimedia search is temporarily busy. Please try again.');
          }
          return (searchData.query?.search || [])
            .map((h) => h.title || '')
            .filter(Boolean);
        };

        let titles = await searchFiles(`filetype:audio ${q}`);
        if (titles.length === 0) {
          titles = await searchFiles(`filetype:video ${q}`);
        }

        if (titles.length === 0) {
          res.json({ items: [] });
          return;
        }

        const infoUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
          titles.slice(0, 12).join('|')
        )}&prop=imageinfo&iiprop=url|mime&format=json`;
        const infoData = (await fetchJsonWithTimeout(infoUrl)) as {
          query?: {
            pages?: Record<
              string,
              {
                title?: string;
                imageinfo?: Array<{ url?: string; mime?: string; descriptionurl?: string }>;
              }
            >;
          };
        };

        const rawWikiItems = Object.entries(infoData.query?.pages || {})
          .map(([pageKey, p]) => {
            const info = p.imageinfo?.[0];
            if (!info?.url) return null;
            const mime = (info.mime || '').toLowerCase();
            const cleanUrl = info.url.split('?')[0];
            const isAv =
              mime.startsWith('video/') ||
              mime.startsWith('audio/') ||
              mime === 'application/ogg' ||
              /\.(ogv|webm|mp4|ogg|opus|mp3|wav|flac)$/i.test(cleanUrl);
            if (!isAv) return null;
            const isVideo = mime.startsWith('video/') || /\.(ogv|webm|mp4)$/i.test(cleanUrl);
            const cleanTitle = (p.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ');
            const slug = cleanTitle.slice(0, 24).replace(/[^a-zA-Z0-9_-]/g, '');
            return {
              id: `wiki-${pageKey}-${slug || 'media'}`,
              source: 'wikimedia' as const,
              externalId: cleanTitle,
              title: cleanTitle,
              speaker: 'Wikimedia Commons',
              year: '',
              quoteText: `Public-domain archival ${isVideo ? 'video' : 'audio'} recording`,
              startSec: 0,
              mediaType: isVideo ? ('video' as const) : ('audio' as const),
              videoUrl: isVideo ? cleanUrl : undefined,
              audioUrl: !isVideo ? cleanUrl : undefined,
              pageUrl: info.descriptionurl || 'https://commons.wikimedia.org',
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        const items = Array.from(new Map(rawWikiItems.map((it) => [it.id, it])).values());
        const payload = { items: items.slice(0, 12) };
        setCached(cacheKey, payload, 300_000);
        res.json(payload);
        return;
      }

      if (source === 'librivox') {
        const url = `https://librivox.org/api/feed/audiobooks?title=${encodeURIComponent(q)}&format=json&limit=12`;
        const data = (await fetchJsonWithTimeout(url)) as {
          books?: Array<{
            id?: string;
            title?: string;
            copyright_year?: string;
            description?: string;
            url_librivox?: string;
            authors?: Array<{ first_name?: string; last_name?: string }>;
          }>;
        };
        const books = data.books || [];
        const items = Array.from(
          new Map(
            books
              .filter((b) => Boolean(b.id))
              .map((b) => {
                const author = b.authors?.[0]
                  ? `${b.authors[0].first_name || ''} ${b.authors[0].last_name || ''}`.trim()
                  : 'LibriVox Reader';
                const item = {
                  id: `lv-${b.id}`,
                  source: 'librivox' as const,
                  externalId: String(b.id),
                  title: b.title || `LibriVox #${b.id}`,
                  speaker: author || 'LibriVox',
                  year: b.copyright_year || '',
                  quoteText: (b.description || 'Public-domain spoken-word recording').replace(/<[^>]+>/g, '').slice(0, 180),
                  startSec: 0,
                  mediaType: 'audio' as const,
                  pageUrl: b.url_librivox || `https://librivox.org`,
                };
                return [item.id, item] as const;
              })
          ).values()
        );
        const payload = { items };
        setCached(cacheKey, payload);
        res.json(payload);
        return;
      }

      if (source === 'youtube') {
        const ytRes = await fetch(
          `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (!ytRes.ok) {
          throw new Error(`YouTube search HTTP ${ytRes.status}`);
        }
        const html = await ytRes.text();
        const match = html.match(/var ytInitialData = (\{.+?\});<\/script>/s);
        if (!match) {
          throw new Error('Could not parse YouTube search results');
        }
        const data = JSON.parse(match[1]) as {
          contents?: {
            twoColumnSearchResultsRenderer?: {
              primaryContents?: {
                sectionListRenderer?: {
                  contents?: Array<{
                    itemSectionRenderer?: {
                      contents?: Array<{
                        videoRenderer?: {
                          videoId?: string;
                          title?: { runs?: Array<{ text?: string }> };
                          ownerText?: { runs?: Array<{ text?: string }> };
                          lengthText?: { simpleText?: string };
                          publishedTimeText?: { simpleText?: string };
                          detailedMetadataSnippets?: Array<{
                            snippetText?: { runs?: Array<{ text?: string }> };
                          }>;
                        };
                      }>;
                    };
                  }>;
                };
              };
            };
          };
        };
        const sections =
          data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
            ?.contents || [];
        const seen = new Set<string>();
        const items = [];
        for (const sec of sections) {
          const list = sec.itemSectionRenderer?.contents || [];
          for (const entry of list) {
            const v = entry.videoRenderer;
            const videoId = String(v?.videoId || '').trim();
            if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) continue;
            seen.add(videoId);
            const title = (v?.title?.runs || []).map((r) => r.text || '').join('').trim();
            if (!title) continue;
            const channel = v?.ownerText?.runs?.[0]?.text || 'YouTube';
            const lengthText = v?.lengthText?.simpleText || '';
            const publishedText = v?.publishedTimeText?.simpleText || '';
            const snippet =
              v?.detailedMetadataSnippets?.[0]?.snippetText?.runs
                ?.map((r) => r.text || '')
                .join('')
                .trim() || '';
            items.push({
              id: `yt-${videoId}`,
              source: 'youtube' as const,
              externalId: videoId,
              title,
              speaker: channel,
              year: [lengthText, publishedText].filter(Boolean).join(' · '),
              quoteText: snippet
                ? snippet.slice(0, 180)
                : 'YouTube video · preview & bookmark cue timestamps',
              startSec: 0,
              mediaType: 'video' as const,
              thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
              pageUrl: `https://www.youtube.com/watch?v=${videoId}`,
            });
            if (items.length >= 12) break;
          }
          if (items.length >= 12) break;
        }
        const payload = { items };
        setCached(cacheKey, payload);
        res.json(payload);
        return;
      }

      res.status(400).json({ error: 'Unsupported archive source' });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Archive search failed' });
    }
  });

  // 3. Resolve direct MP4/MP3 media URLs for Internet Archive, NASA, and LibriVox
  app.get('/api/quotes/resolve', async (req, res) => {
    const source = String(req.query.source || '').trim();
    const id = String(req.query.id || '').trim();
    if (!id || id.length > 200 || !/^[a-zA-Z0-9._-]+$/.test(id)) {
      res.status(400).json({ error: 'Invalid item identifier' });
      return;
    }

    try {
      if (source === 'archive') {
        const meta = (await fetchJsonWithTimeout(`https://archive.org/metadata/${encodeURIComponent(id)}`)) as {
          files?: Array<{ name?: string; format?: string }>;
        };
        const files = meta.files || [];
        const mp4 =
          files.find((f) => f.name?.endsWith('.mp4') && !f.name.endsWith('_512kb.mp4')) ||
          files.find((f) => f.name?.endsWith('.mp4'));
        const mp3 = files.find((f) => f.name?.endsWith('.mp3'));
        const videoUrl = mp4?.name
          ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(mp4.name)}`
          : undefined;
        const audioUrl = mp3?.name
          ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(mp3.name)}`
          : undefined;
        res.json({ videoUrl, audioUrl });
        return;
      }

      if (source === 'nasa') {
        const asset = (await fetchJsonWithTimeout(`https://images-api.nasa.gov/asset/${encodeURIComponent(id)}`)) as {
          collection?: { items?: Array<{ href?: string }> };
        };
        const hrefs = (asset.collection?.items || []).map((i) => i.href || '').filter(Boolean);
        const videoUrl =
          hrefs.find((h) => /~mobile\.mp4$/i.test(h)) ||
          hrefs.find((h) => /~medium\.mp4$/i.test(h)) ||
          hrefs.find((h) => /\.mp4$/i.test(h));
        const audioUrl =
          hrefs.find((h) => /\.mp3$/i.test(h)) ||
          hrefs.find((h) => /\.wav$/i.test(h));
        const toHttps = (u?: string) => (u ? u.replace(/^http:\/\//i, 'https://') : undefined);
        res.json({ videoUrl: toHttps(videoUrl), audioUrl: toHttps(audioUrl) });
        return;
      }

      if (source === 'librivox') {
        const rss = await fetchTextWithTimeout(`https://librivox.org/rss/${encodeURIComponent(id)}`);
        const match = rss.match(/<enclosure[^>]+url="(https?:\/\/[^"]+\.mp3)"/i);
        res.json({ audioUrl: match?.[1] });
        return;
      }

      res.status(400).json({ error: 'Resolver not required or unsupported for this source' });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to resolve media' });
    }
  });

  // 4. Live Talk Radio MP3 Relay (CORS bridge for the FM-1 WASM stream engine)
  app.get('/api/radio-stream', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    let target: URL;
    try {
      target = await assertPublicHttpUrl(rawUrl, false);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const upstream = await fetch(target.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT, 'Icy-MetaData': '0' },
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        controller.abort();
        res.status(upstream.status || 502).end();
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'HEAD' || !upstream.body) {
        controller.abort();
        res.status(200).end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      res.on('close', () => {
        controller.abort();
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(timeout);
      if (!res.headersSent) res.status(502).end();
    }
  });

  // 4b. Live Multilingual Talk/News Radio Discovery (Radio Browser API proxy)
  const RADIO_BROWSER_MIRRORS = [
    'https://de1.api.radio-browser.info',
    'https://nl1.api.radio-browser.info',
    'https://at1.api.radio-browser.info',
  ];
  const COUNTRY_FALLBACK_COORDS: Record<string, [number, number, string]> = {
    KR: [37.5665, 126.978, 'Seoul'],
    CN: [39.9042, 116.4074, 'Beijing'],
    TW: [25.033, 121.5654, 'Taipei'],
    HK: [22.3193, 114.1694, 'Hong Kong'],
    JP: [35.6762, 139.6503, 'Tokyo'],
    IN: [28.6139, 77.209, 'New Delhi'],
    TH: [13.7563, 100.5018, 'Bangkok'],
    VN: [21.0278, 105.8342, 'Hanoi'],
    ID: [-6.2088, 106.8456, 'Jakarta'],
    PH: [14.5995, 120.9842, 'Manila'],
    BD: [23.8103, 90.4125, 'Dhaka'],
    MY: [3.139, 101.6869, 'Kuala Lumpur'],
    PK: [24.8607, 67.0011, 'Karachi'],
    LK: [6.9271, 79.8612, 'Colombo'],
    SG: [1.3521, 103.8198, 'Singapore'],
    IR: [35.6892, 51.389, 'Tehran'],
    EG: [30.0444, 31.2357, 'Cairo'],
    AE: [25.2048, 55.2708, 'Dubai'],
    LB: [33.8938, 35.5018, 'Beirut'],
    QA: [25.2854, 51.531, 'Doha'],
    SA: [24.7136, 46.6753, 'Riyadh'],
    MA: [33.5731, -7.5898, 'Casablanca'],
    IT: [41.9028, 12.4964, 'Rome'],
    RU: [55.7558, 37.6173, 'Moscow'],
    KE: [-1.2921, 36.8219, 'Nairobi'],
    TZ: [-6.7924, 39.2083, 'Dar es Salaam'],
    NG: [6.5244, 3.3792, 'Lagos'],
    ZA: [-26.2041, 28.0473, 'Johannesburg'],
    PL: [52.2297, 21.0122, 'Warsaw'],
    GR: [37.9838, 23.7275, 'Athens'],
    NL: [52.3676, 4.9041, 'Amsterdam'],
    IL: [31.7683, 35.2137, 'Jerusalem'],
    UA: [50.4501, 30.5234, 'Kyiv'],
    ES: [40.4168, -3.7038, 'Madrid'],
    AR: [-34.6037, -58.3816, 'Buenos Aires'],
    CO: [4.711, -74.0721, 'Bogotá'],
    MX: [19.4326, -99.1332, 'Mexico City'],
    BR: [-23.5505, -46.6333, 'São Paulo'],
    PT: [38.7223, -9.1393, 'Lisbon'],
    FR: [48.8566, 2.3522, 'Paris'],
    DE: [52.52, 13.405, 'Berlin'],
    TR: [41.0082, 28.9784, 'Istanbul'],
    GB: [51.5072, -0.1276, 'London'],
    US: [40.7128, -74.006, 'New York'],
    AU: [-33.8688, 151.2093, 'Sydney'],
    CA: [43.6532, -79.3832, 'Toronto'],
  };

  app.get('/api/radio-search', async (req, res) => {
    const language = String(req.query.language || '').trim().toLowerCase().slice(0, 40);
    const query = String(req.query.q || '').trim().slice(0, 80);
    const rawTag = String(req.query.tag || 'talk').trim().toLowerCase();
    const tag = ['talk', 'news', 'public radio', 'culture', ''].includes(rawTag) ? rawTag : 'talk';
    const limit = Math.min(40, Math.max(5, Number(req.query.limit) || 24));

    const params = new URLSearchParams({
      hidebroken: 'true',
      order: 'clickcount',
      reverse: 'true',
      limit: String(limit * 2),
    });
    if (language && language !== 'all') params.set('language', language);
    if (tag) params.set('tag', tag);
    if (query) params.set('name', query);

    let lastErr = 'Radio directory unavailable';
    for (const mirror of RADIO_BROWSER_MIRRORS) {
      try {
        const upstream = await fetch(`${mirror}/json/stations/search?${params.toString()}`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(7000),
        });
        if (!upstream.ok) {
          lastErr = `Directory HTTP ${upstream.status}`;
          continue;
        }
        const rows = (await upstream.json()) as Array<Record<string, unknown>>;
        const seen = new Set<string>();
        const stations = [];
        for (const s of rows) {
          if (stations.length >= limit) break;
          const url = String(s.url_resolved || s.url || '').trim();
          if (!url || (!url.startsWith('https://') && !url.startsWith('http://'))) continue;
          if (s.hls === 1 || /\.m3u8(\?|$)/i.test(url) || /token=|rj-tok=|hash=/i.test(url)) continue;
          if (seen.has(url)) continue;
          const codec = String(s.codec || '');
          if (codec && !/mp3|aac|ogg/i.test(codec)) continue;
          if (s.lastcheckok === 0) continue;
          seen.add(url);

          const cc = String(s.countrycode || '').toUpperCase().slice(0, 2);
          const fb = COUNTRY_FALLBACK_COORDS[cc];
          const rawLat = typeof s.geo_lat === 'number' && Math.abs(s.geo_lat) > 0.01 ? s.geo_lat : fb?.[0];
          const rawLon = typeof s.geo_long === 'number' && Math.abs(s.geo_long) > 0.01 ? s.geo_long : fb?.[1];
          const lat = typeof rawLat === 'number' ? Number(rawLat.toFixed(4)) : 20;
          const lon = typeof rawLon === 'number' ? Number(rawLon.toFixed(4)) : 0;

          const title = String(s.name || '').replace(/\s+/g, ' ').trim().slice(0, 56);
          if (!title) continue;
          const country = String(s.country || cc || 'Global').trim().slice(0, 40);
          const city = String(s.state || fb?.[2] || country).trim().slice(0, 32);
          const rawLang = String(s.language || language || 'Global')
            .split(',')[0]
            .trim();
          const langLabel = rawLang
            ? rawLang.charAt(0).toUpperCase() + rawLang.slice(1)
            : 'Global';

          stations.push({
            id: `rb-${String(s.stationuuid || stations.length).slice(0, 12)}`,
            catalogIndex: 1000 + stations.length,
            title,
            city,
            countryCode: cc || 'UN',
            country,
            language: langLabel,
            kbps: Number(s.bitrate) > 0 ? Number(s.bitrate) : 96,
            url,
            lat,
            lon,
          });
        }
        res.json({ stations });
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Radio directory request failed';
      }
    }
    res.status(502).json({ error: lastErr, stations: [] });
  });

  // 5. Raw media proxy with Range support for <video> and Web Sample Editor decoding (strict allowlist)
  app.get('/api/media-proxy', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    let target: URL;
    try {
      target = await assertPublicHttpUrl(rawUrl, true);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid media URL' });
      return;
    }

    const controller = new AbortController();
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
    if (typeof req.headers.range === 'string') {
      headers.Range = req.headers.range;
    }

    try {
      const upstream = await fetch(target.toString(), { signal: controller.signal, headers });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      res.setHeader('Cache-Control', 'public, max-age=3600');
      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        res.on('close', () => {
          controller.abort();
          nodeStream.destroy();
        });
        nodeStream.pipe(res);
      } else {
        res.end();
      }
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  // 6. Transcode / extract MP3 audio from any allowlisted archive video/audio at a start offset
  app.get('/api/media-mp3', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const startRaw = Number(req.query.start || 0);
    const startSec = Number.isFinite(startRaw) ? Math.max(0, Math.min(7200, Math.floor(startRaw))) : 0;
    const durRaw = Number(req.query.dur || 0);
    const durSec = Number.isFinite(durRaw) && durRaw > 0 ? Math.max(1, Math.min(45, Math.floor(durRaw))) : 0;

    let target: URL;
    try {
      target = await assertPublicHttpUrl(rawUrl, true);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid media URL' });
      return;
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');

    const args = [
      '-loglevel', 'error',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '4',
      ...(startSec > 0 ? ['-ss', String(startSec)] : []),
      '-i', target.toString(),
      ...(durSec > 0 ? ['-t', String(durSec)] : []),
      '-vn',
      '-acodec', 'libmp3lame',
      '-ar', '44100',
      '-ac', '2',
      '-b:a', '128k',
      '-f', 'mp3',
      'pipe:1',
    ];

    const ff = spawn('ffmpeg', args, { shell: false });
    ff.stderr.resume();
    ff.stdout.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    ff.stdout.pipe(res);
    ff.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    ff.on('close', () => {
      if (!res.writableEnded) res.end();
    });
    res.on('close', () => {
      ff.kill('SIGKILL');
    });
  });

  return app;
}

async function startServer() {
  const app = buildApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Radio To Drone Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
