/**
 * The PC's screen as video, straight from it (spec 0039 step 2, ADR-0035). The offer and the answer go through the sealed
 * session, so only the PC of that key can be at the other end. No way through: `gone`, and the pictures go on.
 */
export interface PcVideoEvents {
  offer(sdp: string): void;
  /** the first moment there is something to see */
  shown(stream: MediaStream): void;
  gone(): void;
}

/** Tells a browser the address the world sees it at, and learns nothing else. */
const STUN = 'stun:stun.cloudflare.com:3478';
const GATHER_MS = 800;
const CONNECT_MS = 10_000;

export const canVideo = (): boolean => typeof RTCPeerConnection !== 'undefined';

export class PcVideo {
  private readonly pc = new RTCPeerConnection({ iceServers: [{ urls: STUN }] });
  private readonly taps: RTCDataChannel;
  private readonly late: ReturnType<typeof setTimeout>;
  private over = false;

  constructor(private readonly events: PcVideoEvents) {
    // in order and never lost: a click that comes before its move lands elsewhere
    this.taps = this.pc.createDataChannel('input');
    const { receiver } = this.pc.addTransceiver('video', { direction: 'recvonly' });
    // shown at once, not saved up for smoothness
    if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
    this.pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      const show = () => !this.over && this.events.shown(stream);
      if (e.track.muted) e.track.addEventListener('unmute', show, { once: true });
      else show();
    };
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'connected') clearTimeout(this.late);
      else if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') this.end();
    };
    this.late = setTimeout(() => this.end(), CONNECT_MS);
    void this.begin().catch(() => this.end());
  }

  private async begin(): Promise<void> {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await new Promise<void>((done) => {
      if (this.pc.iceGatheringState === 'complete') return done();
      setTimeout(done, GATHER_MS);
      this.pc.addEventListener(
        'icegatheringstatechange',
        () => this.pc.iceGatheringState === 'complete' && done(),
      );
    });
    const sdp = this.pc.localDescription?.sdp;
    if (!this.over && sdp) this.events.offer(sdp);
  }

  answer(sdp: string): void {
    if (!this.over) this.pc.setRemoteDescription({ type: 'answer', sdp }).catch(() => this.end());
  }

  /** False when it did not go this way. */
  send(m: object): boolean {
    if (this.over || this.taps.readyState !== 'open') return false;
    this.taps.send(JSON.stringify(m));
    return true;
  }

  private end(): void {
    if (this.over) return;
    this.close();
    this.events.gone();
  }

  /** Ended from here: nobody is told. */
  close(): void {
    this.over = true;
    clearTimeout(this.late);
    this.pc.close();
  }
}
