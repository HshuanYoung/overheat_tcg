import type { CinemaEvent } from '../lib/duelCinema';

const isFenghuaPlay = (e: CinemaEvent) =>
  e.kind === 'play' && e.card?.ref === '104010124' && e.card.rarity === 'OHR';

export type MovieFrame = { video: HTMLVideoElement; fadeInMs: number; remainingMs: number };

// One silent decoder per table. Only the public play queue can request a
// clip. Its clock is always subordinate to the battle clock, even on rejoin.
export class DuelMovie {
  private video?: HTMLVideoElement;
  private seq?: number;
  private blocked = false;
  private shownAt?: number;

  prepare(queue: CinemaEvent[]) {
    if (this.video || !queue.some(isFenghuaPlay)) return;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = '/sfx/104010124.mp4';
    this.video = video;
  }

  pause() {
    if (this.video && !this.video.paused) this.video.pause();
    this.shownAt = undefined;
  }

  dispose() {
    this.pause();
    this.video?.removeAttribute('src');
    this.video?.load();
    this.video = undefined;
  }

  sample(e: CinemaEvent, elapsed: number): MovieFrame | undefined {
    const v = this.video;
    if (!v) return;
    if (!isFenghuaPlay(e)) {
      this.pause();
      return;
    }
    const offset = elapsed - 300;
    const remainingMs = Math.min(2400, e.holdMs ?? e.ms - 600) - offset;
    if (this.seq !== e.seq) {
      this.pause();
      if (this.seq !== undefined && v.error) v.load(); // Retry once on a new play.
      this.seq = e.seq;
      this.blocked = false;
    }
    if (offset < 0 || remainingMs <= 0) {
      this.pause();
      if (offset < 0 && !v.seeking && v.readyState && v.currentTime > 0) v.currentTime = 0;
      return;
    }
    if (this.blocked || v.error || v.seeking || v.readyState < v.HAVE_CURRENT_DATA) return;
    // Let the browser decode continuously. Seek only on a late start, a
    // visibility change or drift of more than a few video frames.
    if (Math.abs(v.currentTime * 1000 - offset) > (v.paused ? 34 : 120)) {
      v.currentTime = offset / 1000;
    }
    if (v.paused && !v.ended) {
      v.play().catch(error => {
        if (this.seq === e.seq && error?.name !== 'AbortError') this.blocked = true;
      });
    }
    if (!v.videoWidth || !v.videoHeight || v.paused || v.seeking) return;
    // Never flash a newly loaded clip on screen during the exit fade.
    if (this.shownAt === undefined && remainingMs < 340) return;
    // Include the first drawable frame in a late fade, even if uploading
    // that first texture takes more than a display refresh.
    this.shownAt ??= Math.max(0, offset - 1000 / 60);
    return { video: v, fadeInMs: offset - this.shownAt, remainingMs };
  }
}
