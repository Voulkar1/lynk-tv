/**
 * LYNK TV on Netlify: subtitle search for the TV players (OpenSubtitles.com).
 * The API key and optional account stay on the server, in environment
 * variables: OPENSUBTITLES_API_KEY, OPENSUBTITLES_USERNAME,
 * OPENSUBTITLES_PASSWORD. Credentials are never logged or returned.
 */
import express, { type Request, type Response } from 'express';

const API = 'https://api.opensubtitles.com/api/v1';
const USER_AGENT = 'LYNK TV v0.1';

interface Found {
    fileId: number;
    language: string;
    downloads: number;
    hearingImpaired: boolean;
    release: string;
}

let login: { token: string; base: string; until: number } | undefined;

function apiKey() {
    return process.env['OPENSUBTITLES_API_KEY'] ?? '';
}

function headers(extra: Record<string, string> = {}) {
    return {
        'Api-Key': apiKey(),
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...extra,
    };
}

/** Optional account login: more downloads per day than anonymous use. */
async function userToken(): Promise<{ token: string; base: string } | null> {
    const username = process.env['OPENSUBTITLES_USERNAME'];
    const password = process.env['OPENSUBTITLES_PASSWORD'];
    if (!username || !password) return null;
    if (login && login.until > Date.now()) return login;
    const response = await fetch(`${API}/login`, {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ username, password }),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { token?: string; base_url?: string };
    if (!body.token) return null;
    login = {
        token: body.token,
        base: body.base_url ? `https://${body.base_url}/api/v1` : API,
        until: Date.now() + 12 * 3600_000,
    };
    return login;
}

/** IPTV titles carry tags: "ES | Avatar (2009) [4K]" -> "Avatar". */
export function cleanTitle(raw: string) {
    return raw
        .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
        .replace(/^\s*[A-Z]{2,3}\s*[|:\-–]\s*/i, '')
        .replace(/\b(4K|UHD|FHD|HD|SD|HEVC|H\.?26[45]|1080p|720p|2160p|MULTI|LATINO|CASTELLANO|SUB|DUAL)\b/gi, ' ')
        .replace(/\b(19|20)\d{2}\b\s*$/, ' ')
        .replace(/[|_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

async function search(req: Request, res: Response) {
    if (!apiKey()) {
        res.status(503).json({ message: 'Subtitles are not set up on this server.' });
        return;
    }
    const q = req.query as Record<string, string | undefined>;
    const params = new URLSearchParams();
    const tmdb = Number(q['tmdb'] ?? 0);
    const parentTmdb = Number(q['parentTmdb'] ?? 0);
    const episode = q['type'] === 'episode';
    if (episode && parentTmdb > 0) params.set('parent_tmdb_id', String(parentTmdb));
    else if (!episode && tmdb > 0) params.set('tmdb_id', String(tmdb));
    else params.set('query', cleanTitle(String(q['title'] ?? '')).slice(0, 120));
    if (!params.get('query') && !params.has('tmdb_id') && !params.has('parent_tmdb_id')) {
        res.status(400).json({ message: 'Missing title.' });
        return;
    }
    if (episode) {
        params.set('type', 'episode');
        if (q['season']) params.set('season_number', String(Number(q['season'])));
        if (q['episode']) params.set('episode_number', String(Number(q['episode'])));
    } else {
        params.set('type', 'movie');
        if (/^\d{4}$/.test(q['year'] ?? '')) params.set('year', String(q['year']));
    }
    params.set('order_by', 'download_count');
    const response = await fetch(`${API}/subtitles?${params}`, { headers: headers() });
    if (!response.ok) {
        res.status(502).json({ message: 'The subtitle service did not answer.' });
        return;
    }
    const body = (await response.json()) as {
        data?: {
            attributes?: {
                language?: string;
                download_count?: number;
                hearing_impaired?: boolean;
                release?: string;
                files?: { file_id?: number }[];
            };
        }[];
    };
    // Best (most downloaded) subtitle per language.
    const best = new Map<string, Found>();
    for (const row of body.data ?? []) {
        const a = row.attributes;
        const fileId = a?.files?.[0]?.file_id;
        if (!a?.language || !fileId) continue;
        const found: Found = {
            fileId,
            language: a.language,
            downloads: a.download_count ?? 0,
            hearingImpaired: !!a.hearing_impaired,
            release: String(a.release ?? '').slice(0, 120),
        };
        const current = best.get(a.language);
        if (!current || found.downloads > current.downloads) best.set(a.language, found);
    }
    res.set('Cache-Control', 'no-store').json({
        subtitles: [...best.values()].sort((a, b) => b.downloads - a.downloads),
    });
}

async function file(req: Request, res: Response) {
    const fileId = Number(req.params['id']);
    if (!apiKey() || !Number.isInteger(fileId) || fileId <= 0) {
        res.status(400).json({ message: 'Invalid subtitle.' });
        return;
    }
    const user = await userToken().catch(() => null);
    const response = await fetch(`${user?.base ?? API}/download`, {
        method: 'POST',
        headers: headers({
            'Content-Type': 'application/json',
            ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
        }),
        body: JSON.stringify({ file_id: fileId, sub_format: 'srt' }),
    });
    if (response.status === 406 || response.status === 429) {
        res.status(429).json({ message: 'Daily subtitle limit reached. Try again tomorrow.' });
        return;
    }
    const body = (await response.json().catch(() => ({}))) as { link?: string };
    if (!response.ok || !body.link || !/^https:\/\//.test(body.link)) {
        res.status(502).json({ message: 'The subtitle could not be downloaded.' });
        return;
    }
    const subtitle = await fetch(body.link);
    if (!subtitle.ok) {
        res.status(502).json({ message: 'The subtitle could not be downloaded.' });
        return;
    }
    const text = (await subtitle.text()).slice(0, 2_000_000);
    res.set('Cache-Control', 'no-store').type('application/x-subrip').send(text);
}

/** Mounted at /subtitles; `token` is the server access code (null: open). */
export function subtitlesRouter(token: string | null) {
    const router = express.Router();
    router.use((req, res, next) => {
        if (!token || req.get('authorization') === `Bearer ${token}`) next();
        else res.status(401).json({ message: 'Access code required.' });
    });
    router.get('/search', (req, res, next) => search(req, res).catch(next));
    router.get('/file/:id', (req, res, next) => file(req, res).catch(next));
    return router;
}
