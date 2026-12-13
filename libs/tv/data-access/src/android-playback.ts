import { Media, Playback, Progress, mediaTitle } from '@iptvnator/tv/util';

/** LYNK TV Android (Fire TV / Android TV): bridge injected by the app shell. */
export interface LynkAndroidBridge {
    /** Full-screen native player (Media3). */
    play(url: string, title: string, startMs: number): void;
    /** Same, with what the player needs to search subtitles (JSON). */
    playMedia?(url: string, title: string, startMs: number, info: string): void;
    /** Native video laid over the web preview box (CSS px of the page). */
    preview?(
        url: string,
        x: number,
        y: number,
        width: number,
        height: number,
        pageWidth: number
    ): void;
    stopPreview?(): void;
}
type NativeDone = (positionMs: number, durationMs: number, ended: boolean) => void;
type ShellWindow = {
    LynkAndroid?: LynkAndroidBridge;
    __lynkBackend?: { url: string; token: string };
    __lynkNativeDone?: NativeDone;
    __lynkPreviewError?: (code: string) => void;
};
const shell = () => window as unknown as ShellWindow;
export const androidBridge = () => shell().LynkAndroid;

/**
 * One Android playback: live channels preview in the web preview box and go
 * full screen when the app's player view does (second OK); movies and series
 * open full screen straight away. Back from the native player returns here.
 */
export class AndroidPlayback {
    private observer?: MutationObserver;
    private ended = false;
    constructor(
        private readonly android: LynkAndroidBridge,
        private readonly video: HTMLVideoElement,
        private readonly item: Media,
        private readonly playback: Playback,
        private readonly resume: number,
        private readonly revision: number,
        private readonly save: (progress: Progress) => Promise<void>,
        private readonly failure: (message: string) => void,
        private readonly closed: () => void
    ) {}

    start() {
        const host = this.host();
        shell().__lynkNativeDone = (position, duration, ended) =>
            this.nativeClosed(position, duration, ended);
        shell().__lynkPreviewError = (code) =>
            this.failure(`This channel could not be played (${code}).`);
        if (this.item.kind !== 'live' || !this.android.preview || !host) {
            this.openFullscreen();
            return;
        }
        this.observer = new MutationObserver(() => this.layoutChanged());
        this.observer.observe(host, {
            attributes: true,
            attributeFilter: ['class', 'hidden'],
        });
        this.layoutChanged();
    }

    end() {
        this.ended = true;
        this.observer?.disconnect();
        this.android.stopPreview?.();
    }

    private host() {
        return this.video.closest('.native-player') as HTMLElement | null;
    }

    private fullscreen() {
        return !!this.host()?.classList.contains('fullscreen');
    }

    private layoutChanged() {
        if (this.ended) return;
        if (this.fullscreen()) {
            this.openFullscreen();
            return;
        }
        // Measure once the preview box is laid out.
        requestAnimationFrame(() => {
            const host = this.host();
            if (this.ended || !host || host.hidden || this.fullscreen()) return;
            const box = host.getBoundingClientRect();
            if (box.width < 2 || box.height < 2) return;
            this.android.preview?.(
                this.playback.url,
                box.left,
                box.top,
                box.width,
                box.height,
                window.innerWidth
            );
        });
    }

    private openFullscreen() {
        this.android.stopPreview?.();
        const startMs =
            this.item.kind !== 'live' &&
            Number.isFinite(this.resume) &&
            this.resume > 0
                ? Math.floor(this.resume * 1000)
                : 0;
        const title = mediaTitle(this.item);
        if (this.android.playMedia && this.item.kind !== 'live')
            this.android.playMedia(
                this.playback.url,
                title,
                startMs,
                JSON.stringify(this.subtitleInfo())
            );
        else this.android.play(this.playback.url, title, startMs);
    }

    /** Search terms for subtitles: TMDB ids when known, otherwise the title. */
    private subtitleInfo() {
        const item = this.item;
        const tmdbOf = (media?: Media) => {
            const raw = media?.raw ?? {};
            const id = Number(
                media?.metadata?.tmdbId ?? raw['tmdb'] ?? raw['tmdb_id'] ?? 0
            );
            return Number.isFinite(id) && id > 0 ? id : 0;
        };
        const episode = item.kind === 'episode';
        return {
            server: shell().__lynkBackend?.url ?? '',
            token: shell().__lynkBackend?.token ?? '',
            type: episode ? 'episode' : 'movie',
            title: episode ? (item.seriesTitle ?? item.title) : item.title,
            year: episode ? (item.seriesYear ?? '') : (item.year ?? ''),
            season: item.season ?? 0,
            episode: item.episode ?? 0,
            tmdb: episode ? 0 : tmdbOf(item),
            parentTmdb: episode ? tmdbOf(item.parentSeries) : 0,
        };
    }

    private nativeClosed(positionMs: number, durationMs: number, ended: boolean) {
        if (this.ended) return;
        if (this.item.kind !== 'live')
            this.save({
                item: this.item,
                seconds: Math.max(0, positionMs / 1000),
                duration: durationMs > 0 ? durationMs / 1000 : 0,
                updated: Date.now(),
                revision: this.revision,
                ...(ended ? { watched: true } : {}),
            }).catch(() => undefined);
        if (this.item.kind !== 'live') {
            this.end();
            this.closed();
        }
        // Leave the web full-screen view; a live channel then returns to its
        // preview (layoutChanged), movies and series to their page.
        if (this.fullscreen())
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    keyCode: 27,
                    bubbles: true,
                })
            );
    }
}
