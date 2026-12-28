// A draft has its own finite microphone stream. It never feeds the realtime socket.
import { rt } from './rt';

const MAX = 180 * 16000 * 2;
export type Hint = { at: number; notes: string[] };
export type Draft = { text: string; hints: Hint[] };

export class Note {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private capture: AudioWorkletNode | null = null;
  private parts: ArrayBuffer[] = [];
  private bytes = 0;
  private timer = 0;
  private ended = false;
  private request = new AbortController();
  private off = () => {};
  constructor(private report: (sec: number) => void, private done: (v: Draft | string) => void) {}

  async begin() {
    if (!rt.connected || !rt.surfaceActive || document.hidden) return this.fail('请回到已连接的本机主窗口再试。');
    const id = crypto.randomUUID();
    const valid = new Promise<boolean>((resolve) => {
      this.off = rt.on(m => {
        if (m.t === 'draft_ready' && m.id === id) resolve(m.ok === true);
        if ((m.t === '_conn' && !m.connected) || (m.t === '_surface' && !m.active)) {
          resolve(false);
          this.fail('窗口切换或连接断开，已停止听写。');
        }
      });
      this.request.signal.addEventListener('abort', () => resolve(false), { once: true });
      this.timer = window.setTimeout(() => resolve(false), 3500);
    });
    rt.send({ t: 'draft', on: true, id });
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.hidden);
    if (!(await valid)) return this.fail('语音通道还没就绪，或另一个窗口正在听写。');
    if (this.ended) return;
    clearTimeout(this.timer);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
      });
      if (this.ended) { stream.getTracks().forEach(t => t.stop()); return; }
      this.stream = stream;
      const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.timer = window.setTimeout(() => this.fail('收音没有启动，请检查麦克风。'), 7000);
      await Promise.all([ctx.resume(), ctx.audioWorklet.addModule('rt-worklet.js?v=3')]);
      if (this.ended) return;
      const node = this.capture = new AudioWorkletNode(ctx, 'jarvis-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (event) => {
        if (this.capture !== node) return;
        const part: ArrayBuffer = event.data.pcm;
        if (!(part instanceof ArrayBuffer) || !part.byteLength) return;
        if (!this.bytes) {
          clearTimeout(this.timer);
          this.timer = window.setTimeout(() => void this.finish(), 180000);
        }
        const take = Math.min(part.byteLength, MAX - this.bytes);
        this.parts.push(take < part.byteLength ? part.slice(0,take) : part);
        this.bytes += take;
        this.report(Math.floor(this.bytes / 32000));
        if (this.bytes >= MAX) void this.finish();
      };
      const sink = ctx.createGain();
      sink.gain.value = 0;
      ctx.createMediaStreamSource(stream).connect(node).connect(sink).connect(ctx.destination);
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (this.stream === stream) this.fail('麦克风已断开，录音已丢弃。');
      });
    } catch {
      this.fail('未能打开麦克风。请检查本机授权后重试。');
    }
  }

  private visibility = () => { if (document.hidden) this.hidden(); };
  private hidden = () => this.fail('听写窗口已离开前台，已停止收音。');
  private stop() {
    clearTimeout(this.timer);
    this.capture?.disconnect();
    this.capture?.port.close();
    this.capture = null;
    const stream = this.stream;
    this.stream = null;
    stream?.getTracks().forEach(t => t.stop());
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.parts = [];
    rt.send({ t: 'draft', on: false });
    this.off();
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.hidden);
  }

  cancel() {
    if (this.ended) return;
    this.ended = true;
    this.request.abort();
    this.stop();
  }

  private fail(msg: string) {
    if (this.ended) return;
    this.cancel();
    this.done(msg);
  }

  async finish() {
    if (this.ended || !this.capture) return;
    if (this.bytes < 8000) return this.fail('时间太短，请再说一遍。');
    const body = new Blob(this.parts, { type: 'application/octet-stream' });
    this.stop();
    this.report(-1);
    this.timer = window.setTimeout(() => this.fail('本机转写超时，请分成较短的两段。'), 95000);
    try {
      const res = await fetch('/api/asr/dictation', {
        method: 'POST', body, redirect: 'error', cache: 'no-store', signal: this.request.signal
      });
      if (res.status === 429) return this.fail('上一段还在转写，请稍后再试。');
      if (!res.ok) throw new Error();
      const value: Draft = await res.json();
      if (!value.text?.trim()) return this.fail('没听清这段话，请靠近麦克风再试。');
      if (!this.ended) {
        clearTimeout(this.timer);
        this.ended = true;
        this.done(value);
      }
    } catch {
      this.fail('本机转写没有完成，原输入已保留。');
    }
  }
}
