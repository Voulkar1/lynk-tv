import { Media, Playback, Progress, mediaTitle } from '@iptvnator/tv/util';

/** LYNK TV Android (Fire TV / Android TV): bridge injected by the app shell. */
export interface LynkAndroidBridge {
    /** Full-screen native player (Media3). */
    play(url: string, title: string, startMs: number): void;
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
        this.android.play(this.playback.url, mediaTitle(this.item), startMs);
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
