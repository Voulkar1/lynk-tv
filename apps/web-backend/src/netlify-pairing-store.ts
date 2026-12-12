/**
 * LYNK TV on Netlify: phone-setup (QR) sessions kept in Netlify Blobs, so the
 * TV's polls and the phone's submit can land on different function instances.
 * Same rules as the in-memory PairingStore: short-lived, one use, and the
 * phone never receives the TV's token.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import {
    parseSettingsDraft,
    parseSourceDraft,
    PhoneSettingsDefaults,
    SetupPurpose,
} from '@iptvnator/tv/util';
import { PairingError } from './app/tv-setup/pairing-store';
import type { PairingStoreLike } from './app/tv-setup/pairing-router';

type Status = 'waiting' | 'pending' | 'saved' | 'rejected' | 'cancelled';

interface StoredSession {
    tvToken: string;
    phoneToken: string;
    expiresAt: number;
    status: Status;
    purpose: SetupPurpose;
    defaults?: PhoneSettingsDefaults;
    source?: unknown;
    settings?: unknown;
}

const TTL_MS = 5 * 60_000;
const token = () => randomBytes(24).toString('base64url');

export class BlobPairingStore implements PairingStoreLike {
    private store = () =>
        getStore({ name: 'lynk-tv-pairing', consistency: 'strong' });

    async create(
        _ip: string,
        purpose: SetupPurpose = 'source',
        defaults?: PhoneSettingsDefaults
    ) {
        if (!['source', 'settings'].includes(purpose))
            throw new PairingError(400, 'Invalid setup purpose.');
        let safeDefaults: PhoneSettingsDefaults | undefined;
        if (purpose === 'settings') {
            try {
                const parsed = parseSettingsDraft(defaults);
                safeDefaults = {
                    layout: parsed.layout,
                    epg: parsed.epg,
                    tmdb: {
                        enabled: parsed.tmdb.enabled,
                        language: parsed.tmdb.language,
                        hasKey: defaults?.tmdb.hasKey === true,
                    },
                };
            } catch {
                throw new PairingError(400, 'Invalid settings defaults.');
            }
        }
        const id = token();
        const session: StoredSession = {
            tvToken: token(),
            phoneToken: token(),
            expiresAt: Date.now() + TTL_MS,
            status: 'waiting',
            purpose,
            ...(safeDefaults ? { defaults: safeDefaults } : {}),
        };
        await this.store().setJSON(id, session);
        const { tvToken, phoneToken, expiresAt } = session;
        return { id, tvToken, phoneToken, expiresAt };
    }

    async read(id: string, supplied: string, role: 'tv' | 'phone') {
        const s = await this.authorize(id, supplied, role);
        return {
            status: s.status,
            purpose: s.purpose,
            ...(s.defaults ? { defaults: s.defaults } : {}),
            ...(role === 'tv' && s.settings
                ? { settings: s.settings as ReturnType<typeof parseSettingsDraft> }
                : {}),
            expiresAt: s.expiresAt,
            ...(role === 'tv' && s.source
                ? { source: s.source as ReturnType<typeof parseSourceDraft> }
                : {}),
        };
    }

    async submit(id: string, supplied: string, value: unknown) {
        const s = await this.authorize(id, supplied, 'phone');
        if (s.status !== 'waiting')
            throw new PairingError(409, 'This link has already been used.');
        try {
            if (s.purpose === 'settings') s.settings = parseSettingsDraft(value);
            else s.source = parseSourceDraft(value);
        } catch (error) {
            throw new PairingError(
                400,
                error instanceof Error ? error.message : 'Invalid source.'
            );
        }
        s.status = 'pending';
        await this.store().setJSON(id, s);
        return { status: s.status };
    }

    async finish(id: string, supplied: string, outcome: unknown) {
        const s = await this.authorize(id, supplied, 'tv');
        if (!['saved', 'rejected', 'cancelled'].includes(String(outcome)))
            throw new PairingError(400, 'Invalid result.');
        if (s.status === outcome) return { status: s.status };
        if (
            (outcome !== 'cancelled' && s.status !== 'pending') ||
            ['saved', 'rejected', 'cancelled'].includes(s.status)
        )
            throw new PairingError(409, 'This setup session is already closed.');
        s.status = outcome as Status;
        delete s.source;
        delete s.settings;
        await this.store().setJSON(id, s);
        return { status: s.status };
    }

    private async authorize(id: string, supplied: string, role: 'tv' | 'phone') {
        const s = /^[A-Za-z0-9_-]{32}$/.test(id)
            ? ((await this.store().get(id, { type: 'json' })) as StoredSession | null)
            : null;
        if (!s || s.expiresAt <= Date.now()) {
            if (s) await this.store().delete(id).catch(() => undefined);
            throw new PairingError(
                410,
                'This setup link expired. Open a new QR code on the TV.'
            );
        }
        const expected = Buffer.from(role === 'tv' ? s.tvToken : s.phoneToken);
        const given = Buffer.from(supplied);
        if (given.length !== expected.length || !timingSafeEqual(given, expected))
            throw new PairingError(403, 'This setup link is not valid.');
        return s;
    }
}
