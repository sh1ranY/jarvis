/* 贾维斯实时音频：麦克风采集（降到 16kHz）和流式播放（24kHz → 设备采样率）。 */
class JarvisCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.acc = 0;
    this.sum = 0;
    this.n = 0;
    this.out = new Int16Array(512);
    this.o = 0;
    this.peak = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i];
      this.n++;
      this.acc += 1;
      if (this.acc >= this.ratio) {
        this.acc -= this.ratio;
        let v = this.sum / this.n;
        this.sum = 0;
        this.n = 0;
        if (v > 1) v = 1;
        else if (v < -1) v = -1;
        const a = v < 0 ? -v : v;
        if (a > this.peak) this.peak = a;
        this.out[this.o++] = v * 32767;
        if (this.o === 512) {
          const buf = this.out.buffer.slice(0);
          this.port.postMessage({ pcm: buf, peak: this.peak }, [buf]);
          this.o = 0;
          this.peak = 0;
        }
      }
    }
    return true;
  }
}

class JarvisPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.cur = null;
    this.pos = 0;
    this.buffered = 0;
    this.rebuffer = false;
    this.sincePacket = 0;
    this.fade = 0;
    this.step = 24000 / sampleRate;
    this.playing = false;
    this.gain = this.target = 1;
    this.hold = false;
    this.remaining = 0;
    this.blocks = 0;
    this.peak = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.begin || d.flush) this.rebuffer = false;
      if (d.flush) {
        this.gain = this.target = 1;
        this.hold = false;
        this.remaining = 0;
        this.queue = [];
        this.cur = null;
        this.pos = 0;
        this.buffered = 0;
        if (this.playing) this.port.postMessage({ drained: true });
        this.playing = false;
      } else if (Number.isFinite(d.gain)) {
        // 先放轻，持续说话才暂停。短附和后从剩余的那一帧恢复。
        this.hold = d.hold === true;
        this.target = this.hold ? 0 : d.gain;
        this.remaining = Math.round(sampleRate * (this.hold ? 0.012 : 0.06));
      } else if (d.pcm) {
        const a = new Int16Array(d.pcm);
        if (!a.length) return;
        this.sincePacket = 0;
        this.queue.push(a);
        this.buffered += a.length;
      }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    // 开口优先，断流后多攒一点。末尾小包等不到下一包也要放完。
    if (!this.playing && this.buffered &&
        (this.buffered >= (this.rebuffer ? 7200 : 1440) || this.sincePacket >= sampleRate * 0.15)) {
      this.playing = true;
      this.fade = 0;
    }
    this.sincePacket += out.length;
    if (this.playing) {
      for (let i = 0; i < out.length; i++) {
        if (this.hold && !this.remaining) {
          out.fill(0, i);
          break;
        }
        if (!this.cur) this.cur = this.queue.shift();
        const idx = this.pos | 0;
        const frac = this.pos - idx;
        const a = this.cur[idx];
        const b = idx + 1 < this.cur.length ? this.cur[idx + 1] : this.queue[0] ? this.queue[0][0] : a;
        if (this.remaining) this.gain += (this.target - this.gain) / this.remaining--;
        const envelope = Math.min(1, this.fade++ / (sampleRate * 0.005), (this.buffered - this.pos) / 120);
        const v = (a + (b - a) * frac) / 32768 * this.gain * envelope;
        out[i] = v;
        const av = v < 0 ? -v : v;
        if (av > this.peak) this.peak = av;
        this.pos += this.step;
        if (this.pos >= this.cur.length) {
          this.pos -= this.cur.length;
          this.buffered -= this.cur.length;
          this.cur = null;
          if (!this.buffered) {
            this.playing = false;
            this.rebuffer = true;
            this.pos = 0;
            this.port.postMessage({ drained: true });
            break;
          }
        }
      }
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    }
    if (++this.blocks >= 6) {
      this.port.postMessage({ level: this.peak });
      this.blocks = 0;
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor('jarvis-capture', JarvisCapture);
registerProcessor('jarvis-player', JarvisPlayer);
