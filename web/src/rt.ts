/**
 * 实时通道：一条 WebSocket 同时走三样东西——
 *   上行：麦克风 16kHz PCM16（二进制）和少量指令（JSON）
 *   下行：贾维斯的声音 24kHz PCM16（二进制）和状态、字幕、卡片（JSON）
 * 声音边到边放，不等整句。
 */

type Msg = { t: string; [k: string]: any };
type Listener = (msg: Msg) => void;

const HUD = /[?&]hud=1/.test(location.search);

function clientId(): string {
  const key = 'jarvis.rt.clientId';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `${HUD ? 'hud' : 'web'}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

export class Realtime {
  readonly hud = HUD;
  connected = false;
  micOn = false;
  drafting = false;
  /** 浏览器是否真的开了回声消除。开了，贾维斯说话时你才能直接插话。 */
  aec = false;
  /** 声音被浏览器拦着，要用户点一下页面才能响 */
  needsGesture = false;
  micLevel = 0;
  outLevel = 0;
  /** 闭嘴：只出字不出声。开关存在网关那边，所有窗口一起变 */
  quiet = false;
  /** 多个窗口（悬浮窗 / 主界面）同时开着时，只有当前在用的那个收音和出声 */
  surfaceActive = (window as any).__jarvisSurfaceActive !== false;

  private boardOpen = false;
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private player: AudioWorkletNode | null = null;
  private capture: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private listeners = new Set<Listener>();
  private retry = 0;
  private closed = false;
  private starting: Promise<boolean> | null = null;

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(msg: Msg) {
    for (const fn of this.listeners) fn(msg);
  }

  // ── 连接 ────────────────────────────────────────────────────────────────
  connect() {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    this.closed = false;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/rt?clientId=${clientId()}&aec=${this.aec ? 1 : 0}&state=standby&pause=1&notice=1`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.player?.port.postMessage({ gain: 1 });
      this.retry = 0;
      this.connected = true;
      this.emit({ t: '_conn', connected: true });
      if (this.micOn) this.send({ t: 'aec', on: this.aec });
      this.sendSurface();
      if (this.boardOpen) {
        this.setBoardOpen(true);
        this.requestCard('board');
      }
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      if (typeof ev.data !== 'string') {
        if (this.player && !this.drafting && this.surfaceActive && !this.quiet) this.player.port.postMessage({ pcm: ev.data }, [ev.data as ArrayBuffer]);
        return;
      }
      let msg: Msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.t === 'duck') {
        const duck = !!msg.on && this.surfaceActive;
        this.player?.port.postMessage({ gain: duck ? 0.35 : 1, hold: duck && !!msg.hold });
      }
      if (msg.t === 'speak_begin') this.player?.port.postMessage({ begin: true });
      if (msg.t === 'flush') this.player?.port.postMessage({ flush: true });
      if (msg.settings) this.applyQuiet(!!msg.settings.quiet);
      this.emit(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.connected = false;
      this.player?.port.postMessage({ flush: true });
      this.emit({ t: '_conn', connected: false });
      if (this.closed) return;
      // 这台设备被取消了配对：重新打开就是输码的那一页
      fetch('/api/rt/status')
        .then((r) => r.status === 401 && location.reload())
        .catch(() => {});
      const wait = Math.min(5000, 400 * 2 ** this.retry++);
      setTimeout(() => this.connect(), wait);
    };
    ws.onerror = () => ws.close();
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }

  send(msg: Msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  // ── 声音输出 ─────────────────────────────────────────────────────────────
  private async ensureAudio(): Promise<AudioContext> {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      // 网关让浏览器把它缓存一天：改了 rt-worklet.js 就把 v 加一
      await ctx.audioWorklet.addModule('rt-worklet.js?v=3');
      const player = new AudioWorkletNode(ctx, 'jarvis-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
      player.port.onmessage = (e) => {
        if (typeof e.data.level === 'number') this.outLevel = e.data.level;
      };
      player.connect(ctx.destination);
      this.ctx = ctx;
      this.player = player;
      ctx.onstatechange = () => this.checkGesture();
    }
    // 被浏览器拦着时 resume() 会一直不返回，等 0.4 秒就往下走；真放行了 onstatechange 会通知
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
    this.checkGesture();
    return this.ctx;
  }

  private checkGesture() {
    const need = !!this.ctx && this.ctx.state !== 'running';
    if (need !== this.needsGesture) {
      this.needsGesture = need;
      this.emit({ t: '_audio', needsGesture: need });
    }
  }

  /** 在一次点击或按键里调用：让浏览器允许出声。打字提问时也能听到回答。 */
  async unlock() {
    try {
      await this.ensureAudio();
    } catch {
      /* 没有声音设备时仍可看字幕 */
    }
  }

  // ── 麦克风 ───────────────────────────────────────────────────────────────
  startMic(): Promise<boolean> {
    if (this.drafting) return Promise.resolve(false);
    if (window.jarvisSample) {
      this.micOn = true;
      this.emit({ t: '_mic', on: true });
      return Promise.resolve(true);
    }
    if (this.micOn) return Promise.resolve(true);
    if (!this.starting) this.starting = this.doStartMic().finally(() => (this.starting = null));
    return this.starting;
  }

  private async doStartMic(): Promise<boolean> {
    let pendingStream: MediaStream | undefined;
    try {
      // 先拿麦克风，再开声音通道：没点过页面时，浏览器只对“正在收音的页面”放行声音，
      // 顺序反过来会一直卡在等你点一下
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      pendingStream = stream;
      const ctx = await this.ensureAudio();
      if (this.drafting) {
        stream.getTracks().forEach(t => t.stop());
        return false;
      }
      const track = stream.getAudioTracks()[0];
      this.aec = track?.getSettings?.().echoCancellation === true;
      const source = ctx.createMediaStreamSource(stream);
      const capture = new AudioWorkletNode(ctx, 'jarvis-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      capture.port.onmessage = (e) => {
        this.micLevel = e.data.peak || 0;
        if (capture === this.capture && !this.drafting && this.surfaceActive && this.ws?.readyState === WebSocket.OPEN) this.ws.send(e.data.pcm);
      };
      // 接一个音量为 0 的出口，保证各家浏览器都会持续驱动采集节点
      const sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(capture).connect(sink).connect(ctx.destination);
      track?.addEventListener('ended', () => { if (this.stream === stream) this.stopMic(); });
      this.stream = stream;
      this.source = source;
      this.capture = capture;
      this.micOn = true;
      this.send({ t: 'aec', on: this.aec });
      this.emit({ t: '_mic', on: true, aec: this.aec });
      return true;
    } catch (err: any) {
      pendingStream?.getTracks().forEach(t => t.stop());
      const why = !navigator.mediaDevices ? '这个地址是 http，浏览器不给用麦克风，可以打字' : err?.name === 'NotAllowedError' ? '麦克风没有授权' : `麦克风打不开：${err?.message || err}`;
      this.emit({ t: '_mic', on: false, error: why });
      return false;
    }
  }

  stopMic() {
    if (!this.micOn) return;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source?.disconnect();
    this.capture?.port.close();
    this.capture?.disconnect();
    this.stream = null;
    this.source = null;
    this.capture = null;
    this.micOn = false;
    this.micLevel = 0;
    this.send({ t: 'standby' });
    this.emit({ t: '_mic', on: false });
  }

  // ── 指令 ────────────────────────────────────────────────────────────────
  summon() {
    this.send({ t: 'summon' });
  }

  standby() {
    this.send({ t: 'standby' });
  }

  /** 让贾维斯马上闭嘴：本地先清掉没放完的声音，再告诉服务器 */
  stopSpeaking() {
    this.player?.port.postMessage({ flush: true });
    this.send({ t: 'stop' });
  }

  sendText(text: string) {
    this.send({ t: 'text', text });
  }

  /** 数据板开着时，网关会把变化推过来；关了就不推 */
  setBoardOpen(open: boolean) {
    this.boardOpen = open;
    this.send({ t: 'board', open });
  }

  finishFollowup(id: string) {
    this.send({ t: 'followup', id });
  }

  requestCard(type: string) {
    this.send({ t: 'card', type });
  }

  /** 按下的那一刻就没声了，不等网关 */
  setQuiet(on: boolean) {
    this.applyQuiet(on);
    this.send({ t: 'quiet', on });
  }

  private applyQuiet(on: boolean) {
    if (on && !this.quiet) this.player?.port.postMessage({ flush: true });
    this.quiet = on;
  }

  /** “手头的活”上的按钮 */
  job(id: string, act: 'approve' | 'reject' | 'cancel') {
    this.send({ t: 'task', id, act });
  }

  /** 告诉网关这个窗口是不是正在用的那个：主动播报（简报、任务完成）只从正在用的窗口出声。 */
  sendSurface() {
    this.send({ t: 'surface', active: this.surfaceActive, visible: document.visibilityState === 'visible', native: !!(window as any).jarvisNative });
  }

  setSurfaceActive(active: boolean) {
    // Mac 应用里允许直接出声：窗口一显示就把播放准备好，不用先点光球
    if (active && (window as any).jarvisNative) void this.unlock();
    if (active === this.surfaceActive) return this.sendSurface();
    this.surfaceActive = active;
    if (!active) {
      this.player?.port.postMessage({ flush: true });
      this.send({ t: 'standby' });
    }
    this.sendSurface();
    this.emit({ t: '_surface', active });
  }
}

export const rt = new Realtime();
// 调试用：在浏览器控制台里可以直接看通道状态
(window as any).__jarvisRt = rt;
