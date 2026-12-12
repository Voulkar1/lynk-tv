import { PhoneReview } from './phone-review';
import { PhoneInstructions, PhoneSetupPanel } from './phone-setup-panel';
import { useEffect, useRef, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import {
    createPairing,
    finishPairing,
    pairingState,
    PairingSession,
    PairingState,
} from '@iptvnator/tv/data-access';
import {
    parseSourceDraft,
    applySettingsDraft,
    phoneSettingsDefaults,
    SetupPurpose,
} from '@iptvnator/tv/util';
import { restoreFocus } from '@iptvnator/tv/ui';
import { TvModel } from './use-tv';
/** LYNK TV: QR code with the LYNK link mark in the middle (error level H). */
async function lynkQr(url: string) {
    const plain = await QRCode.toDataURL(url, {
        width: 360,
        margin: 4,
        errorCorrectionLevel: 'H',
    });
    try {
        const image = new Image();
        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = reject;
            image.src = plain;
        });
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 360;
        const ctx = canvas.getContext('2d');
        if (!ctx || typeof Path2D === 'undefined') return plain;
        ctx.drawImage(image, 0, 0, 360, 360);
        const box = 84;
        const x = (360 - box) / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - 6, x - 6, box + 12, box + 12);
        ctx.fillStyle = '#161616';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, x, box, box, 18);
        else ctx.rect(x, x, box, box);
        ctx.fill();
        ctx.save();
        ctx.translate(180, 180);
        ctx.scale(1.25, 1.25);
        ctx.translate(-24, -24);
        ctx.strokeStyle = '#C9A04A';
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const d of [
            'M19 29l10-10',
            'M22 13.5l4-4a8.5 8.5 0 0 1 12 12l-4 4',
            'M26 34.5l-4 4a8.5 8.5 0 0 1-12-12l4-4',
        ])
            ctx.stroke(new Path2D(d));
        ctx.restore();
        return canvas.toDataURL('image/png');
    } catch {
        return plain;
    }
}
export function PhoneSetup({
    tv,
    purpose = 'source',
    compact = false,
    auto = false,
    onSettingsApplied,
}: {
    tv: TvModel;
    purpose?: SetupPurpose;
    compact?: boolean;
    /** LYNK TV: show the QR straight away and renew it when it expires. */
    auto?: boolean;
    onSettingsApplied?: () => void;
}) {
    const settings = purpose === 'settings';
    const [session, setSession] = useState<PairingSession>();
    const [state, setState] = useState<PairingState>();
    const [qr, setQr] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [remaining, setRemaining] = useState(0);
    const saved = useRef(false);
    const pendingSave = useRef<Promise<void>>();
    const owner = useRef<{ session: PairingSession; backend: string }>();
    const operation = useRef<AbortController>();
    useEffect(
        () => () => {
            operation.current?.abort();
            const current = owner.current;
            if (current)
                void (pendingSave.current ?? Promise.resolve())
                    .catch(() => undefined)
                    .then(() =>
                        finishPairing(
                            current.backend,
                            current.session,
                            saved.current ? 'saved' : 'cancelled',
                            new AbortController().signal
                        )
                    )
                    .catch(() => undefined);
        },
        []
    );
    async function start() {
        operation.current?.abort();
        const abort = new AbortController();
        operation.current = abort;
        setBusy(true);
        setError('');
        saved.current = false;
        pendingSave.current = undefined;
        try {
            const next = await createPairing(
                tv.data.backend,
                tv.data.backendToken,
                abort.signal,
                purpose,
                settings ? phoneSettingsDefaults(tv.data) : undefined
            );
            if (abort.signal.aborted) return;
            owner.current = { session: next, backend: tv.data.backend };
            const url = `${tv.data.backend}/tv/setup#${next.id}.${next.phoneToken}`;
            setQr(await lynkQr(url));
            if (abort.signal.aborted) return;
            setState(undefined);
            setSession(next);
            setRemaining(Math.ceil((next.expiresAt - Date.now()) / 1000));
            if (!auto) restoreFocus('phone-cancel');
        } catch {
            if (!abort.signal.aborted)
                setError(
                    'Phone setup could not start. Check the backend connection.'
                );
        } finally {
            if (!abort.signal.aborted) setBusy(false);
        }
    }
    useEffect(() => {
        if (!session) return;
        const abort = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const poll = async () => {
            if (abort.signal.aborted) return;
            const seconds = Math.max(
                0,
                Math.ceil((session.expiresAt - Date.now()) / 1000)
            );
            setRemaining(seconds);
            if (!seconds) {
                if (auto) {
                    owner.current = undefined;
                    setSession(undefined);
                    setQr('');
                    setState(undefined);
                    return;
                }
                setError(
                    'This QR code expired. Close it and create a new one.'
                );
                return;
            }
            try {
                const next = await pairingState(
                    owner.current!.backend,
                    session,
                    abort.signal
                );
                if (abort.signal.aborted) return;
                setState((previous) => {
                    if (
                        next.status === 'pending' &&
                        previous?.status !== 'pending'
                    )
                        restoreFocus('phone-confirm');
                    return next;
                });
            } catch {
                if (!abort.signal.aborted)
                    setError(
                        'Connection interrupted. Retrying until this code expires.'
                    );
            }
            if (!abort.signal.aborted) timer = setTimeout(poll, 1200);
        };
        void poll();
        return () => {
            abort.abort();
            clearTimeout(timer);
        };
    }, [session]);
    useEffect(() => {
        if (auto && tv.backend.connected && !session && !busy && !error)
            void start();
    }, [auto, tv.backend.connected, session, busy, error]);
    async function finish(outcome: 'saved' | 'rejected' | 'cancelled') {
        if (!session || !owner.current) return;
        const abort = new AbortController();
        operation.current = abort;
        setBusy(true);
        setError('');
        try {
            if (outcome === 'saved' && !saved.current) {
                const current = await pairingState(
                    owner.current.backend,
                    session,
                    abort.signal
                );
                if (abort.signal.aborted) return;
                if (
                    current.status !== 'pending' ||
                    (settings ? !current.settings : !current.source)
                )
                    throw new Error('expired');
                const source = {
                    ...(!settings ? parseSourceDraft(current.source) : {}),
                    id: `phone-${session.id}`,
                };
                pendingSave.current = tv
                    .update((data) =>
                        settings
                            ? applySettingsDraft(data, current.settings)
                            : {
                                  ...data,
                                  activeId: source.id,
                                  sources: [
                                      ...data.sources.filter(
                                          (s) => s.id !== source.id
                                      ),
                                      source as import('@iptvnator/tv/util').Source,
                                  ],
                              }
                    )
                    .then(() => {
                        saved.current = true;
                        // Receipt delivery can fail independently of this committed write.
                        if (settings) onSettingsApplied?.();
                    });
                await pendingSave.current;
            }
            if (abort.signal.aborted) return;
            await finishPairing(
                owner.current.backend,
                session,
                outcome,
                abort.signal
            );
            owner.current = undefined;
            setSession(undefined);
            setQr('');
            setState(undefined);
            if (outcome === 'saved')
                tv.navigate(settings ? 'settings' : 'home');
            else if (!auto) restoreFocus('phone-start');
        } catch {
            if (!abort.signal.aborted)
                setError(
                    saved.current
                        ? 'Saved on this TV. Retry to deliver confirmation to your phone.'
                        : 'Changes were not saved. Check TV storage, connection and required fields, then retry.'
                );
        } finally {
            if (!abort.signal.aborted) setBusy(false);
        }
    }
    return (
        <section
            class={`phone-setup ${compact ? 'compact-phone-setup' : ''}`}
            aria-label={settings ? 'Settings from phone' : 'Add from phone'}
        >
            <div hidden={compact}>
                <h2>
                    {settings
                        ? 'Set up from your phone'
                        : 'Add from your phone'}
                </h2>
                <p class="muted">
                    {settings
                        ? 'Paste your TMDB key and adjust TV settings, then confirm here.'
                        : 'Scan the code with your phone camera, fill in your Xtream details, then confirm here.'}
                </p>
            </div>
            {!session && auto && !error ? (
                <p class="muted">Preparing QR…</p>
            ) : !session ? (
                <button
                    type="button"
                    class="primary"
                    data-focus="phone-start"
                    disabled={!tv.backend.connected || busy}
                    onClick={() => void start()}
                >
                    {busy
                        ? 'Preparing QR…'
                        : settings
                          ? 'Set up from phone'
                          : 'Add from phone'}
                </button>
            ) : (
                <PhoneSetupPanel compact={compact}>
                    {state?.source || state?.settings ? (
                        <PhoneReview
                            state={state}
                            busy={busy}
                            remaining={remaining}
                            saved={saved.current}
                            confirm={() => void finish('saved')}
                            decline={() => void finish('rejected')}
                        />
                    ) : (
                        <PhoneInstructions qr={qr} remaining={remaining} />
                    )}
                    <button
                        type="button"
                        hidden={auto && !(state?.source || state?.settings)}
                        data-focus="phone-cancel"
                        disabled={busy}
                        onClick={() => {
                            if (!remaining || saved.current) {
                                owner.current = undefined;
                                setSession(undefined);
                                setQr('');
                                setState(undefined);
                                setError('');
                                restoreFocus('phone-start');
                            } else void finish('cancelled');
                        }}
                    >
                        Close setup
                    </button>
                </PhoneSetupPanel>
            )}
            {!tv.backend.connected && !session ? (
                <p class="muted">Connect a backend to enable phone setup.</p>
            ) : null}
            {error ? <p role="alert">{error}</p> : null}
        </section>
    );
}
