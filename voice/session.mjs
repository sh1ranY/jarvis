/**
 * Transport-independent public session core. Callbacks receive accepted turns.
 * No chat service, device bridge, model or task executor is connected here.
 */
import { randomUUID } from 'node:crypto';
import { microphones } from './addressing.mjs';
import { namedGate } from './name-only.mjs';
import { LocalAttention, stopParts, decideTurn } from './turn-policy.mjs';
import { postNotice, receiveReceipt, rejectReceipt } from './notice-receipt.mjs';
import { spokenCopy, sayNumbers } from './spoken-text.mjs';
import { parsePanelCommand, parseCloseCommand, parseAnalyticsCommand } from './card-commands.mjs';
import { parseVoiceCommand } from './voice-command.mjs';

const makeId = prefix => prefix + '-' + randomUUID();
const THINK_LEVELS = { fast: true, balanced: true, deep: true };

export function parseMessageVoice(text) {
  const t = String(text || '').replace(/[，。！？,.!?\s]/g, '');
  if (t.length > 24 || !/(消息|微信|邮件|通知|播报)/.test(t)) return null;
  if (/(别|不要|不用|停止|关掉|关闭|先别|暂停)(再|给我|帮我)?(念|播|读|报)|(念|播报|读)(消息|微信)?.{0,3}(关掉|关了|停)/.test(t)) return 'off';
  if (/群.{0,6}(也|都)(要)?(念|播|读|报)|(全部|所有).{0,4}(消息|微信).{0,4}(念|播|读|报)/.test(t)) return 'all';
  if (/(恢复|继续|打开|开始|重新|以后|来|有)(了)?.{0,6}(消息|微信|邮件)?.{0,6}(念|播报|读|报)(给我|出来|一下)?|(消息|微信)(要|就|都)?(念|读|播)(给我|出来)/.test(t)) return 'people';
  return null;
}

function wantsBriefing(text) {
  const t = String(text || '').trim();
  if (
    // “简报”常被听写成“剪报”“检报”，前后也常带“嗯”“给我”“吧”
    /^(?:嗯|呃|那|好)*[，,]?(?:你)?(?:给我|帮我)?(?:把)?(?:播报|播放|播|讲|听|念|打开|来|看)?(?:一下|一份|个)?(?:今天|今日|晨间|早上|每日)?的?(?:简报|剪报|检报|捡报)(?:念|播|讲|放)?(?:一下|给我听|出来)?(?:吧|呗)?[。！？?]*$/i.test(
      t
    )
  ) {
    return true;
  }
  return false;
}

const CONTINUATION_WINDOW_MS = 15_000; // 被打断后多久内再开口，算“接着上一句说”
const EARLY_BARGE_CHARS = 6; // 正式回答说出不到这么多字（约 1.2 秒）就被打断，多半是它抢话了
const GREET_DELAY_MS = 1200;

const VOICE_FOLLOWUP_MS = 90_000; // 换过声音后这么久内，“继续”“三号”也算换声音

/** 听懂“思考强度/档位”这类口令，返回 fast/balanced/deep 或 null。改语气（温柔、说话简短）不归这里管。 */
export function parseThinkLevel(text) {
  // 只有整句都在说“想多深、讲多长”才算。“让 Codex 开最高做一版”“详细讲一下死锁”是正经要求，当成口令就把话吞了（2026-12-27）。
  const raw = String(text || '').replace(/[\s，。！？,.!?、]/g, '');
  if (/说话|语气|温柔|客气|凶一?点/.test(raw)) return null; // 那是改语气
  const t = raw.replace(/^(?:贾维斯|嗯|呃|哦|好[的了啦]?|行|那|你|请|麻烦|帮我|给我|能不能|可不可以|以后)+/, '')
    .replace(/(?:可以吗|行不行|行吗|好吗|吧|了|啊|呢|嘛|一下)+$/, '');
  if (!t || t.length > 14) return null;
  const knob = (way) => new RegExp(`^把?你?的?(?:那个)?(?:思考|强度|深度|档位|脑子)+(?:给我)?(?:调|开|拉|设|切|换)?(?:到|成|得)?(?:最|再)?(?:${way})(?:一?点|些|档)?$|^(?:调|开|拉|切|换)(?:到|成)?(?:最|再)?(?:${way})(?:一?点|些)?(?:档|模式)?$`);
  if (knob('大|高|深|满|强|详细').test(t) || /^(?:回答|想)得?(?:再)?(?:详细|深入|仔细|透彻)(?:一?点|些)$/.test(t)) return 'deep'; // “讲详细一点”“深入讲讲”是要他现在就展开，交给模型
  if (knob('小|低|浅|弱|快').test(t) || /^(?:再)?(?:讲|说|答|回答)?得?(?:再)?(?:简短|简单|精简|扼要|短)(?:一?点|些|模式)?(?:讲|说|答)?$|^少(?:讲|说)(?:一?点|些|两句)$|^(?:话)?(?:别|不要)(?:这么|那么|太)?(?:啰嗦|长|多)$|^(?:话太多|太啰嗦)$/.test(t)) return 'fast';
  if (knob('中|适中|均衡|正常').test(t) || /^(?:均衡|适中)(?:一?点|模式|档)?$/.test(t)) return 'balanced';
  return null;
}

/** “静音”“别出声”“只出字”→ true；“可以说话了”“取消静音”→ false；别的 → null。“别说了”只是叫停这一句，不算。 */
export function parseQuiet(text) {
  const t = String(text || '').replace(/[\s，。！？,.!?]/g, '').replace(/^(嗯|呃|好|那|行|贾维斯|你)+/, '');
  if (!t || t.length > 16) return null;
  // 一时让出话头不能悄悄改成一直静音。
  if (/^(?:嘘+|(?:先|暂时)?(?:安静|静音)(?:一下|一会儿?|一阵|下)|(?:先|暂时)(?:别|不要|不用)(?:再)?(?:出声|说话|讲话|吭声)|安静)(?:了|吧|呀)?$/.test(t))return null;
  if (/^(可以|能|恢复|继续|重新|开始|打开|把)?(你)?(说话|出声|讲话|发声|声音|语音)(打开|开开|恢复)?(了|吧|啦)$|^(取消|解除|关掉?|退出|别|不用|不要)(再)?(静音|闭嘴)(了|吧|模式)?$|^(打开|恢复|开)(一下)?(声音|语音|说话)(吧|了)?$|^把?(声音|语音)(打开|恢复|开开)(吧|了)?$|^出(点|个)?声(吧|啊)?$/.test(t)) return false;
  if (/^(闭嘴|静音|安静|安静(一?点|一?下|一会儿?)|嘘+)(吧|模式)?$|^(先|你先)?(别|不要|不用|不准|先别)(再)?(出声|说话|讲话|发声|吭声)(了|吧)?$|^只(出|显示|打|给我|要)(字|文字)(幕)?(就行|就好|吧)?$|^(把)?(声音|语音)(关掉?|关了|关一下|停掉)(吧|了)?$|^关掉?(一下)?(声音|语音)(吧)?$/.test(t)) return true;
  return null;
}

/** 只改语音副本，读清课号、日期、时刻和比例。 */
export function speakable(text) {
  return sayNumbers(spokenCopy(text));
}

export class Realtime {
  constructor({ engine = {}, mind, inbox, transport, db, getConfig = () => ({}), updateConfig,
    log = () => {}, forMe, onTurn, onInterrupted, onSettings, voices = [] } = {}) {
    this.engine = engine;
    this.mind = mind ?? {
      detectCards: () => [], card: async () => null,
      situation: async () => ({london: {date: null}, exams: [], insights: []})
    };
    this.inbox = inbox;
    this.db = db;
    this.getConfig = getConfig;
    this.updateConfig = updateConfig;
    this.onTurn = onTurn;
    this.onInterrupted = onInterrupted;
    this.onSettings = onSettings;
    this.voices = voices;
    this.log = log;
    this.forMe = forMe ?? new LocalAttention();
    this.sessions = new Map();
    this.link = transport ?? null;
    this.linkReady = typeof transport?.send === 'function';
    this.metrics = [];
    this.playback = [];
    this.heardLines = [];
    this.persist = {lastGreetDate: null, voice: null, idleSec: 180, bargeIn: 'auto', msgVoice: 'people', quiet: false};
    this.closed = false;
  }

  shutdown() {
    this.closed = true;
    this.draftOwner = null;
    this.forMe.close?.();
    try { this.link?.close(); } catch {}
    this.link = null;
    this.linkReady = false;
    for (const s of this.sessions.values()) {
      this._dropSpec(s);
      s.active?.finishReminder?.(false);
      clearTimeout(s.greetTimer);
      rejectReceipt(s);
      try { s.client?.close(); } catch {}
      try { s.py?.close(); } catch {}
    }
  }

  // The host identifies the window. Never infer local access from a client message.
  attachClient(id, client, {local = false, noticeReceipts = false} = {}) {
    if (this.closed || !id || typeof client?.send !== 'function')
      throw new TypeError('Expected a live session and a client with send()');
    const s = this._sess(id);
    if (s.client) this._detach(s, s.client);
    Object.assign(s, {client, local, noticeReceipts, native: false, hidden: false, noticeHidden: noticeReceipts});
    const receive = msg => {
      if (this.closed || s.client !== client || !msg) return;
      if (msg.t === 'draft') return this._draft(s, client, msg);
      if (msg.t === 'notice_ack') {
        receiveReceipt(s,client,msg);
        return;
      }
      if (msg.t === 'surface') {
        s.native = Boolean(msg.native);
        if (s.local && s.native && !s.hidden && msg.active===false) this._leaveMic(s);
        s.hidden = msg.active === false;
        s.noticeHidden = s.noticeReceipts && msg.visible!==true;
        if(s.hidden || s.noticeHidden)rejectReceipt(s,client);
        if (msg.active && msg.native) s.lastActiveAt = Date.now(); // Mac 应用里刚显示出来的窗口
        return;
      }
      if (msg.t === 'board') s.boardOpen = Boolean(msg.open);
      if (s.local && msg.t === 'quiet') this.updateSettings({quiet: Boolean(msg.on)});
    };
    return {receive, close: () => this._detach(s, client)};
  }

  _detach(s, client) {
    if (s.client !== client) return;
    if (this.draftOwner === client) this.draftOwner = null;
    rejectReceipt(s, client);
    this._leaveMic(s);
    s.client = null;
    s.hidden = true;
  }

  // Events are already decoded. The caller owns both transports.
  acceptVoice(msg) {
    if (this.closed || !msg || (msg.session && !this.sessions.get(msg.session)?.client)) return;
    return this._onVoiceEvent(msg);
  }

  _savePersist() { this.onSettings?.({...this.persist}); }

  _sess(id) {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, client: null, py: null, recent: [], active: null, continuation: null, greetTimer: null, chain: Promise.resolve() };
      this.sessions.set(id, s);
    }
    return s;
  }

  _toClient(s, payload) {
    if (s?.client?.readyState !== 1) return false;
    try { s.client.send(JSON.stringify(payload)); return true; }
    catch { return false; }
  }

  _toAll(payload) {
    for (const s of this.sessions.values()) this._toClient(s, payload);
  }

  _toVoice(payload) {
    if (payload.t==='say') {
      const peer=this.sessions.get(payload.session);
      if (peer?.local) payload={...payload, micScope:peer.native?'native':'browser'};
    }
    if (this.linkReady) this.link.send(JSON.stringify(payload));
  }

  voiceCatalog() {
    const currentVoice = this.voices.find(v => v.id === this.persist.voice) ?? this.voices[0];
    return {voices: this.voices, current: currentVoice?.id ?? null, currentVoice};
  }

  settings() {
    return { addressMode: this.persist.addressMode==='called'?'called':'auto', idleSec: this.persist.idleSec, bargeIn: this.persist.bargeIn, msgVoice: this.persist.msgVoice, quiet: this.persist.quiet, thinkLevel: this.getConfig().thinkLevel || 'fast' };
  }

  updateSettings(patch = {}) {
    if (Number.isFinite(+patch.idleSec)) this.persist.idleSec = Math.max(20, Math.min(1800, Math.round(+patch.idleSec)));
    if (['auto', 'on', 'off'].includes(patch.bargeIn)) this.persist.bargeIn = patch.bargeIn;
    if (['people', 'all', 'off'].includes(patch.msgVoice)) this.persist.msgVoice = patch.msgVoice;
    if (typeof patch.quiet === 'boolean') this._setQuiet(patch.quiet);
    if (['called','auto'].includes(patch.addressMode)&&patch.addressMode!==this.settings().addressMode) {
      this.persist.addressMode=patch.addressMode;
      // Never replay a greeting or a previously authorized soft-end across a mode change.
      const local=[...this.sessions.values()].find(s=>s.local);
      if (local) {
        for(const s of this.sessions.values())if(s.local&&s.active){
          s.active.quiet=true;
          s.active.finishReminder?.(false);
          this._toVoice({t:'cancel',session:s.id,reason:'attention'});
        }
        this._attention(local,true);
      } else this.inbox?.silencePending?.();
    }
    // 思考强度是 config 字段（大脑读它），不进 realtime 的本地持久化
    if (Object.hasOwn(THINK_LEVELS, patch.thinkLevel)) this.updateConfig?.({ thinkLevel: patch.thinkLevel });
    this._savePersist();
    this._toVoice({ t: 'settings', ...this.settings() });
    this._toAll({ t: 'settings', settings: this.settings() });
    return this.settings();
  }

  /** 闭嘴：正在说的马上停，后面的只出字。字照常出完，麦克风照常听。 */
  _setQuiet(on) {
    this.persist.quiet = on;
    if (!on) return;
    for (const s of this.sessions.values()) {
      if (s.active) {
        s.active.finishReminder?.(false);
        s.active.quiet = true;
      }
      if (s.client) this._toVoice({ t: 'cancel', session: s.id, reason: 'quiet' });
    }
  }

  /** 让他听到一句（filler：“稍等”这类过渡语）。闭嘴时不出声，但马上回到“在听”，不让他干等。 */
  _say(s, active, text, filler) {
    if (!text) return;
    if (this._away(s)) return;
    if (!active.quiet) return this._toVoice({ t: 'say', session: s.id, turn: active.turn, text, filler });
    if (!active.idled && !filler) this._toVoice({ t: 'idle', session: s.id });
    active.idled = true;
  }

  _rememberUtterance(s,utt) {
    if (!utt) return;
    if (s.micUtt===utt) s.micUtt=null;
    s.consumed??=new Set();
    s.consumed.add(utt);
    if (s.consumed.size>32) s.consumed.delete(s.consumed.values().next().value);
  }

  // 主窗口和悬浮窗共享一个本机麦克风。只废止已交接的语音判断，
  // 不把窗口交接当作转向别人，也不取消其它设备或键盘输入。
  _leaveMic(s) {
    for (const id of [s.micUtt,s.check?.utt,s.hearing?.utt,s.authorized?.utt,s.approved])
      this._rememberUtterance(s,id);
    this._dropSpec(s);
    this._cancelGreet(s);
    s.hearing=s.approved=s.authorized=s.micUtt=s.attachedName=null;
    s.first=false;
    s.callUntil=0;
    s.join=s.continuation=null;
    s.attentionEpoch=(s.attentionEpoch||0)+1;
  }

  async _onVoiceEvent(msg) {
    this.lastEvent = msg.t;
    const s = msg.session ? this._sess(msg.session) : null;
    if (s?.local && s.native) {
      const takesMic=msg.t==='wake' || msg.t==='speech_start';
      if (takesMic || ['heard','soft_end','commit','resume'].includes(msg.t)) {
        if (s.hidden) {
          this._rememberUtterance(s,msg.utt);
          return;
        }
        if (msg.utt && s.consumed?.has(msg.utt)) return;
        if (takesMic) {
          for (const peer of this.sessions.values()) {
            if (peer!==s && peer.local && peer.native &&
                (peer.check || peer.hearing || peer.approved || peer.hidden && (peer.micUtt || peer.greeting || peer.greetTimer)))
              this._leaveMic(peer);
          }
        }
        if (msg.utt && msg.t!=='wake') s.micUtt=msg.utt;
      }
    }
    if (msg.t === 'wake' || msg.t === 'speech_start') this.forMe.warm?.();
    switch (msg.t) {
      case 'heard':
        return this._heard(s, msg);
      case 'soft_end':
        return this._onSoftEnd(s, msg);
      case 'resume':
        if (s.check?.utt === msg.utt) this._dropSpec(s);
        if (s.hearing?.utt === msg.utt) s.hearing = { utt: msg.utt };
        if (s.authorized?.utt===msg.utt) s.authorized=s.approved=null;
        return;
      case 'commit':
        return this._onCommit(s, msg);
      case 'barge_in':
        return this._onBargeIn(s, msg);
      case 'speech_start':
        if(s){
          const now=Date.now();
          s.attachedName=s.callUntil>=now&&msg.utt ? {utt:msg.utt,at:now}:null;
          s.callUntil=0;
        }
        this.mind?.wiki?.touch();
        return this._cancelGreet(s);
      case 'dismiss':
        s.continuation = null; // “先这样”：刚才那句不用接了
        return this._dropSpec(s);
      case 'state':
        s.voiceState = msg.state;
        if (msg.state === 'standby') {
          if (msg.reason==='asr_error' && !(s.local&&s.native&&s.hidden)) this._attention(s,true,'heard');
          s.callUntil=0;s.attachedName=null;
          this._dropSpec(s);
          s.first = false;
          s.hearing = s.approved = s.authorized = null;
          this._cancelGreet(s);
        }
        return;
      case 'wake':
        return this._onWake(s, msg);
      case 'metrics':
        return this._onMetrics(s, msg);
      case 'answer_audio': {
        const active=s?.active;
        if (active && active.turn===msg.turn && !active.contentAudio &&
            Number.isSafeInteger(msg.speechEndToContentPacketMs) && msg.speechEndToContentPacketMs>=0) {
          active.contentAudio={
            speechEndToContentPacketMs:msg.speechEndToContentPacketMs,
            queuedAheadMs:Number.isSafeInteger(msg.queuedAheadMs) && msg.queuedAheadMs>=0 ? msg.queuedAheadMs : null
          };
          this._recordTurn(s,active);
        }
        return;
      }
      case 'other_input': {
        // The audio process already flushed the local player. Suppress peer
        // windows too, but keep the screen reply and any committed action.
        if (!s?.local || !msg.turn || this._away(s)) return;
        if (s.announcement?.turn!==msg.turn &&
            (s.active?.turn!==msg.turn || s.active.interrupted || s.active.playedOut)) return;
        for (const peer of this.sessions.values()) {
          const active=peer.active;
          if (!peer.local || !active || active.interrupted || active.playedOut || active.quiet) continue;
          active.quiet=active.blockedByMic=true;
          active.finishReminder?.(false);
          this._recordTurn(peer,active);
          if (active.finished) peer.active=null;
        }
        this._logHeard({during:'playback'},{mine:false,by:'播放时设备被占用',action:'away'});
        this._attention(s,true,'heard');
        return;
      }
      case 'spoke':
        if (s?.active && s.active.turn === msg.turn) {
          s.active.playedOut = true;
          s.active.finishReminder?.(!s.active.blockedByMic && !s.active.interrupted && !s.active.ttsFailed && msg.audioMs > 0);
          this._recordTurn(s,s.active);
        }
        if (s?.announcement && s.announcement.turn === msg.turn) s.announcement = null;
        if (s) s.finishedAt = Date.now();
        // 这一轮的声音放得顺不顺：断续了多久、合成有多快
        this.playback.push({
          at: new Date().toISOString(), audioMs: msg.audioMs, underrunMs: msg.underrunMs ?? null,
          underruns: msg.underruns ?? null, rtf: msg.rtf ?? null,
          playbackMode: ['sentence','stream','system'].includes(msg.playbackMode) ? msg.playbackMode : null,
          bodyUnits: Number.isSafeInteger(msg.bodyUnits) && msg.bodyUnits >= 0 ? msg.bodyUnits : null,
          betweenUnitsMs: Number.isSafeInteger(msg.betweenUnitsMs) && msg.betweenUnitsMs >= 0 ? msg.betweenUnitsMs : null,
        });
        if (this.playback.length > 40) this.playback.shift();
        return;
      case 'tts_error':
        if (s?.active && s.active.turn === msg.turn) s.active.ttsFailed = true;
        this.log('[realtime] synthesis failed');
        return;
      default:
        return;
    }
  }

  _convId() {
    return this.db?.ensureConversation(null).id ?? 'demo';
  }

  _mergedText(s, text) {
    const c = s.continuation;
    if (!c) return text;
    const at = s.join?.cont === c ? Math.max(c.at, s.join.at) : c.at;
    if (Date.now() - at >= CONTINUATION_WINDOW_MS) return text;
    return `${c.text.replace(/[。.！!？?，,\s]+$/, '')}，${text}`;
  }

  _addressed(s) {
    s.lastActiveAt = Date.now();
    s.addressed = Math.max(Date.now(), ...(s.mics?.values() || []));
  }

  _logHeard(q, result) {
    const { mine, by, ms } = result;
    const row = { at: new Date().toISOString(), during: q.during, final: q.final, mine, by, ms };
    // 不存转写、不存其他应用名称。中途停顿后接着说的那半句也不能落盘。
    if (result.action) row.action=result.action;

    this.heardLines.push(JSON.stringify(row));
    if (this.heardLines.length > 500) this.heardLines = this.heardLines.slice(-300);
  }

  _wechatText(s, text) {
    const wechat = this.engine?.wechat;
    if (!wechat) return;
    if (wechat.matches(text)) return text;
    const merged = this._mergedText(s, text);
    if (merged !== text && wechat.matches(merged)) return merged;
  }

  _namesOnly(s) { return s.local===true && this.persist.addressMode==='called'; }

  _away(s) { return s.local ? !!(this.localAway || this.draftOwner) : !!s.away; }

  // Only the Mac can reserve the microphone. Pause all local surfaces before
  // acknowledging, so another window cannot turn dictated words into a task.
  _draft(s, client, msg) {
    if (!s.local || s.client !== client) return;
    if (!msg.on) {
      if (this.draftOwner === client) this.draftOwner = null;
      return;
    }
    if (this.draftOwner && this.draftOwner !== client)
      return this._toClient(s, { t:'draft_ready', ok:false, id:msg.id });
    this.draftOwner = client;
    const previous = !!this.localAway;
    this._attention(s, true);
    this.localAway = previous;
    this._toClient(s, { t:'draft_ready', ok:true, id:msg.id });
  }

  // 主窗和同一台 Mac 的悬浮窗共用旁聊状态，远端设备各自独立。
  // 重新点名可以回来，但不改变用户手动设置的「闭嘴」。
  _attention(s, away, origin = '') {
    if (s.local && away) this.inbox?.silencePending?.();
    if (s.local) this.localAway = away;
    else s.away = away;
    for (const peer of this.sessions.values()) {
      if (peer!==s && !(s.local && peer.local)) continue;
      peer.away=away;peer.callUntil=0;peer.attachedName=null;
      if (!away) {
        peer.recent=[];
        continue;
      }
      rejectReceipt(peer);
      peer.attentionEpoch=(peer.attentionEpoch||0)+1;
      peer.approved=peer.authorized=peer.hearing=peer.join=peer.continuation=peer.announcement=null;
      peer.first=false;
      this._dropSpec(peer);
      this._cancelGreet(peer);
      if (peer!==s || origin!=='heard') {
        if (peer.active && !peer.active.quiet && !peer.active.playedOut) this._interrupt(peer,{heard:'',onPurpose:true});
        this._toVoice({t:'standby', session:peer.id, reason:'side'});
      }
    }
  }

  async _judge(s, msg) {
    const { text, named, final=true, during='listening' }=msg;
    const now=Date.now(), cfg=this.getConfig?.()||{};
    const recent=(s.recent||[]).map(r=>({ago:(now-r.at)/1000})).filter(r=>r.ago<20);
    const q={utt:msg.utt,text,named,final,during,recent,uncertain:msg.uncertain===true,...microphones(s,msg.apps),
      assistantName:cfg.assistantName, wakePhrase:cfg.wakePhrase,
      saying:s.announcement?.text || (!s.active?.privateWechat && s.active?.said.join('')) || s.lastReply,
      asked:s.asked, ago:(now-s.finishedAt)/1000, away:this._away(s),
      first:!!s.first && now-(s.addressed||0)<12000,
      dialogueOpen:!this._away(s) && !!s.addressed && s.voiceState!=='standby' &&
        now-Math.max(s.addressed,s.finishedAt||0)<this.settings().idleSec*1000,
      directedRecently:now-(s.explicitAt||0)<20000, engaged:now-(s.addressed||0)<20000,
      awaiting:!!(s.lastReply && /[?？]\s*$/.test(s.lastReply) && now-s.finishedAt<18000)};
    const attached=s.attachedName;
    q.afterName=!!(attached&&attached.utt===msg.utt&&now>=attached.at&&now-attached.at<=18000);
    if(this._namesOnly(s)){
      q.namedOnly=true;
      q.attachedName=q.afterName;
      const denied=namedGate(q);
      if(denied)return denied;
    }
    // Private searches stay in this process, even for partial utterances. They
    // never go to a pluggable classifier, history, a dashboard or the heard log.
    const wechat=this._wechatText(s,text);
    if (wechat) {
      const inFocus=s.first || named || ['listening','thinking','speaking'].includes(s.voiceState);
      const denied={action:'ignore',mine:false,private:true,privateWechat:true};
      if (q.apps.length)return {...denied,action:final?'away':'wait',mine:final?false:null};
      if (!inFocus)return denied;
      const result=decideTurn({...q,localCommand:final});
      return {...result,private:true,privateWechat:true};
    }
    // 这里只认语法，不启动查询、对话模型或动作。微信同样先过旁聊判断。
    // 简报会读出私人信息。仅在刚刚互动、仍在听时，承接明确的播放请求。
    // 同用原有语法，但不能只凭“简报”这个名词、近音或半句就开始读。
    const briefing=final && !q.apps.length && q.dialogueOpen && during==='listening' && !q.uncertain && (q.engaged || q.ago<24) &&
      /(?:听|播报|播放|念).{0,8}简报/.test(text) && wantsBriefing(text);
    q.localCommand=final && !q.apps.length && !q.away && (briefing || parseQuiet(text)!==null ||
      !!parseMessageVoice(text) || !!parseThinkLevel(text) || !!parseCloseCommand(text) ||
      !!parseAnalyticsCommand(text) || !!parseVoiceCommand(text,this.voiceCatalog(),{recent:now-(s.voiceSwitchAt||0)<VOICE_FOLLOWUP_MS}) ||
      /打开|调出|调出来|显示|收起|给我看/.test(text) && this.mind.detectCards(text).length>0);
    // 本机判断通常只用几毫秒。异常时宁可漏听，也不把还没判明来源的话送给模型。
    let timer, result;
    try {
      const fail={action:'ignore',by:'未判明',mine:false,ms:0};
      result=await Promise.race([this.forMe.judge(q),new Promise(resolve=>{
        timer=setTimeout(()=>resolve(fail),450);
      })]);
      if (!result || (final && typeof result.mine!=='boolean')) result=fail;
    } catch { result={action:'ignore',by:'接话判断失败',mine:false,ms:0}; }
    finally { clearTimeout(timer); }
    this._logHeard(q,result);
    return { ...result, private:true, privateWechat:!!wechat };
  }

  _rememberOther(s, msg, result) {
    if (result.action==='away') this._attention(s,true);
    else if (!result.privateWechat) s.recent=[...s.recent.slice(-2),{at:Date.now()}];
  }

  async _heard(s, msg) {
    const {utt,n,final}=msg;
    if (s.lastHeard?.utt===utt && n<=s.lastHeard.n || s.consumed?.has(utt)) return;
    s.lastHeard={utt,n};
    s.hearing=msg;
    const result=await this._judge(s,msg);
    // 片段晚到、或用户已继续说，都不能越过更新的判断。
    if (this.closed || s.hearing!==msg || result.mine==null || result.stale) return;
    s.hearing=null;
    if (result.mine) {
      // 片段只许停声。整句转写不同、又开口、麦克风状态改变，都要重新判断。
      if (final) {
        s.authorized={utt,at:Date.now(),text:msg.text,apps:JSON.stringify(msg.apps||[]),result};
        s.approved=utt;
      }
      if (result.action==='stop'||result.tail||!final) s.stopUtt=utt;
      this.forMe.cancelPending?.(utt);
    } else if (!final) return;
    else if (result.action==='away') this._attention(s,true,'heard');
    else this._rememberOther(s,msg,result);
    this._toVoice({t:'verdict',session:s.id,utt,n,mine:result.mine,
      ...(result.action==='away'?{away:true}:{}),...(!result.mine?{private:true}:{})});
  }

  _dropSpec(s) {
    s.check?.run?.abort();
    s.check = null;
  }

  _onSoftEnd(s, msg) {
    this._cancelGreet(s);
    this._dropSpec(s);
    const check = s.check = { utt: msg.utt, text: msg.text, at:Date.now() };
    check.apps=JSON.stringify(msg.apps||[]);
    const granted=s.authorized;
    if (granted && Date.now()-granted.at<5000 && granted.utt===msg.utt && granted.text===msg.text && granted.apps===check.apps && !this._away(s)) {
      check.result=granted.result;
    } else {
      check.wait=this._judge(s,{...msg,final:true}).then(result=>{
        if (s.check===check && result.mine && s.continuation && this._mergedText(s,msg.text)!==msg.text)
          s.join={cont:s.continuation,at:Date.now()};
        return (check.result=result);
      });
    }
    return check;
  }

  async _onCommit(s, msg) {
    this._cancelGreet(s);
    if (msg.utt && s.consumed?.has(msg.utt)) return;
    const same=s.check && Date.now()-s.check.at<5000 && s.check.utt===msg.utt && s.check.text===msg.text && s.check.apps===JSON.stringify(msg.apps||[]);
    const check=same?s.check:this._onSoftEnd(s,msg);
    const result=check.result || await check.wait;
    if (s.check!==check || this.closed) return;
    s.check=s.approved=s.authorized=s.hearing=null;
    s.callUntil=0;s.attachedName=null;
    if (!result.mine || result.stale || (this._away(s) && !result.returning)) {
      if (!result.stale) this._rememberOther(s,msg,result);
      if (result.action==='away') return;
      return this._toVoice({t:'ignored',session:s.id,utt:msg.utt,private:true});
    }
    if (msg.utt && s.consumed?.has(msg.utt)) return;
    this._rememberUtterance(s,msg.utt);
    if (result.returning || msg.named) {
      this._attention(s,false);
      s.explicitAt=Date.now();
    }
    s.first=false;
    this._addressed(s);
    if (msg.dismiss) {
      s.continuation=null;
      return this._toVoice({t:'standby',session:s.id});
    }
    this._toVoice({ t:'accepted', session:s.id, utt:msg.utt });
    if (s.active?.quiet) this._interrupt(s,{heard:s.active.said.join('')});
    const parts=stopParts(msg.text,this.getConfig?.()||{});
    if (result.clarify || msg.uncertain) {
      s.continuation=s.join=null;
      this._toVoice({t:'idle',session:s.id});
      if (result.action==='stop') return; // 只停这轮，不把截断的指令当成持续静音设置
      return this.announce(result.clarify ? '我没听准。你要打开什么？' : '这句没听准，我还没操作。请再说一遍。',{session:s.id});
    }
    // 手动的持续静音设置与一次「停」分开，保持已有的文字回答方式。
    if (parseQuiet(msg.text)===true && !result.tail) {
      s.continuation=s.join=null;
      return this._enqueueTurn(s,{text:msg.text,precomputedRun:null,source:'voice',voiceMeta:msg,specLeadMs:0});
    }
    if (result.action==='stop' || (parts && !parts.tail)) {
      s.continuation=s.join=null;
      return this._toVoice({t:'idle',session:s.id});
    }
    if (result.tail || s.stopUtt===msg.utt) s.continuation=null;
    const text=result.tail || this._mergedText(s,msg.text);
    if (s.continuation && text!==msg.text) s.continuation.at=Date.now();
    s.join=null;
    this._enqueueTurn(s,{text,precomputedRun:null,source:'voice',voiceMeta:msg,specLeadMs:0});
  }

  /** 打字输入：和语音走同一条路，只是没有“提前想”。 */
  submitText(sessionId, text, fileId = null) {
    const s = this._sess(sessionId);
    const clean = String(text || '').trim();
    if (!clean) return;
    this._attention(s,false);
    s.explicitAt=Date.now();
    this._dropSpec(s);
    this._addressed(s);
    s.first = false;
    s.hearing = s.approved = s.authorized = s.announcement = null;
    if (s.active) this._interrupt(s, { heard: s.active.said.join(''), onPurpose: true }); // 屏幕上已经看到的，算说过
    this._toVoice({ t: 'cancel', session: s.id, reason: 'typed' });
    this._enqueueTurn(s, { text: clean, fileId, precomputedRun: null, source: 'text', voiceMeta: null, specLeadMs: 0 });
  }

  _enqueueTurn(s, job) {
    const epoch=s.attentionEpoch||0;
    const current=()=>job.source!=='voice'||(!this._away(s)&&(s.attentionEpoch||0)===epoch);
    if (this.engine.wechat?.matches(job.text)) {
      const client = s.client;
      const local = s.local === true;
      job.precomputedRun?.abort?.();
      this._dropSpec(s);
      s.continuation = null;
      s.chain = s.chain.then(() => current() && this._privateWechat(s, job, client, local))
        .catch(() => this.log('[realtime] 微信本机检索暂时不可用'));
      return;
    }
    s.chain = s.chain.then(() => current() && this._runTurn(s, job)).catch((err) => this.log('[realtime] turn failed'));
  }


  _runTurn(s, job) { return this.onTurn?.(s, job); }

  // A private lookup can never fall through to the public turn handler.
  _privateWechat(s) { this._toVoice({ t: 'idle', session: s.id }); }

  _localCommand(s, text) {
    const quiet = parseQuiet(text);
    if (quiet !== null) {
      return {
        intent: 'quiet',
        run: () => {
          this.updateSettings({ quiet });
          if (s.active) s.active.quiet = quiet;
          return quiet ? '好，我只出字，不出声了。要我说话就再按一下，或者说“可以说话了”。' : '好，我出声了。';
        },
      };
    }
    const close = parseCloseCommand(text);
    if (close) return { intent: 'close_panel', run: () => (this._toClient(s, { t: 'card_close', type: close }), '收起来了。') };
    const target=parsePanelCommand(text,this.getConfig?.());
    if (target) {
      const prepare=async()=>{
        try { return {card:await this.mind.card(target)}; } catch { return {card:null}; }
      };
      const show=({card})=>{
        if (!card || card.type!==target || this._toClient(s,{t:'card',card})===false) return '面板没打开，请再试一下。';
        return target === 'board' ? '数据板打开了。' : (card.title || '面板')+'已调出。';
      };
      return {intent:'open_panel',prepare,show,run:async()=>show(await prepare())};
    }
    return null;
  }

  _onBargeIn(s, msg) {

    s.announcement = null;
    if (msg.by === 'stop') {
      this._addressed(s);
      s.hearing = s.approved = s.authorized = null;
    }
    this._cancelGreet(s);
    this._dropSpec(s);
    const active = s.active;
    if (!active || active.interrupted || active.playedOut) return;
    // 引擎报的是最后出过声的那一轮（也可能是一句主动播报）。不是这一轮，就说明这一轮还没出声，
    // 它报的“说到哪”是上一轮的，不能记到这一轮头上；这一轮排着队没说的也要停
    const mine = msg.turn === active.turn;
    if (!mine) this._toVoice({ t: 'cancel', session: s.id, turn: active.turn, reason: 'barge_in' });
    this._interrupt(s, { heard: mine ? this._withoutFiller(active, String(msg.spokenText || '')) : '', onPurpose: msg.by === 'stop' || msg.by === 'side' || msg.by === 'asr_error' || !!s.approved && s.approved === s.stopUtt });
  }

  /** 过渡语（“稍等”）不算回答。 */
  _withoutFiller(active, spoken) {
    if (!active.held) return spoken;
    if (spoken.startsWith(active.held)) return spoken.slice(active.held.length);
    return active.held.startsWith(spoken) ? '' : spoken;
  }

  /**
   * heard      这一轮的回答，他实际听到（或看到）了哪些字
   * onPurpose  他点了“停”或改用打字：不要和下一句拼起来
   */
  _interrupt(s, { heard, onPurpose = false }) {
    const active = s.active;
    if (!active || active.interrupted) return;
    active.finishReminder?.(false);
    active.interrupted = { at: Date.now(), heard };
    if (active.privateWechat) {
      this._toClient(s, { t: 'reply_done', turn: active.turn, text: '', interrupted: true });
      if (s.active === active) s.active = null;
      return;
    }
    if (active.finished && heard === active.said.join('')) {
      s.active = null; // 整段都听完（或看完）了，不算打断
      return;
    }
    // 回答还没怎么出声他就又开口，多半是接着上一句说。马上记下，他这句说完时好拼成一整句
    if (!onPurpose && !active.acting && heard.trim().length < EARLY_BARGE_CHARS) s.continuation = { turn: active.turn, text: active.text, at: Date.now() };
    Promise.resolve(this.engine.handleBargeIn?.({ conversationId: this._convId(), skipVoiceStop: true })).catch(() => {});
    // 模型早就答完了、只是还在朗读：这一轮已经收尾，这里直接改记录
    if (active.finished) {
      this._recordTurn(s,active);
      this._settleInterrupted(s, active, active.raw);
      this._toClient(s, active.spokenText ? { t: 'reply_cut', turn: active.turn, text: active.spokenText } : { t: 'reply_done', turn: active.turn, text: '', interrupted: true });
      if (s.active === active) s.active = null;
    }
  }

  /** 被打断后：把记录改成“它实际说出口的部分”。已经办了的事，回执原样留着。 */
  _settleInterrupted(s, active, result) {
    this.onInterrupted?.(s, active, result);
  }

  _cancelGreet(s) {
    s.greeting = null;
    if (s?.greetTimer) {
      clearTimeout(s.greetTimer);
      s.greetTimer = null;
    }
  }

  _onWake(s, msg) {
    const mic=microphones(s,msg.apps);
    if (mic.apps.length && msg.source!=='summon') {
      // 这里还没有转写。只写固定的阶段和原因，不把进程名、通知或声音带入日志。
      this._logHeard({during:'wake'},{mine:false,by:'唤醒时设备被占用',action:'away'});
      this._attention(s,true);
      return;
    }
    s.first = ['wake_phrase', 'summon'].includes(msg.source);
    s.approved = s.authorized = null;
    this._cancelGreet(s);
    if (!s.first) return;
    const wasAway=this._away(s);
    this._attention(s,false);
    s.explicitAt=Date.now();
    this._addressed(s);
    // A known short split can only suppress reported speech in auto mode.
    if(msg.source==='wake_phrase'&&msg.named===true&&Number.isInteger(msg.nameAgeMs)&&msg.nameAgeMs>=0&&msg.nameAgeMs<1250){
      s.callUntil=Date.now()+1250-msg.nameAgeMs;
    }
    if (this._namesOnly(s))return;
    if (wasAway) return;
    s.greeting = msg;
    this.mind.situation().then((sit) => {
      if (s.greeting !== msg || this.closed) return;
      if (this.persist.lastGreetDate === sit.london.date) return;
      this._cancelGreet(s);
      // 等一下再开口：如果你唤醒后紧接着就说话，就不打招呼了
      s.greetTimer = setTimeout(() => {
        s.greetTimer = null;
        if (s.active || s.check) return;
        this.persist.lastGreetDate = sit.london.date;
        this._savePersist();
        this.announce(this._greeting(sit), { session: s.id, card: 'today' });
      }, GREET_DELAY_MS);
    });
  }

  _greeting(sit) {
    const hour = Number(String(sit.london.time || '12').slice(0, 2));
    const hello = hour < 5 ? '这么晚还没睡' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    const next = sit.exams[0];
    const point = sit.insights[0]?.text || (next ? `最近的考试是 ${next.course}，还有 ${next.daysLeft} 天。` : '今天没有特别要提醒的。');
    return `${hello}。${point}`;
  }

  /** 贾维斯主动说一句（任务完成、每日第一次唤醒）。 */
  async announce(text, { session = null, card = null, brief = false, inbox = null } = {}) {
    if (!String(text || '').trim()) return 0;
    // 没指定窗口时：优先正在用的那个（最近说过话或被唤起的），否则最后连上的
    const all = [...this.sessions.values()].filter((x) => x.client && (!inbox ||
      (!x.hidden && !x.noticeHidden && x.client.readyState===1 && !this._away(x))));
    const shown = all.filter((x) => !x.hidden);
    const open = shown.length ? shown : all;
    const targets = session
      ? [this._sess(session)].filter(Boolean)
      : open.sort((a, b) => (a.lastActiveAt || 0) - (b.lastActiveAt || 0)).slice(-1);
    let delivered = 0;
    for (const s of targets) {
      if (!s.client || this._away(s)) continue;
      const epoch=s.attentionEpoch||0, recipient=s.client;
      // Receipt-aware clients acknowledge a committed screen update. Older clients
      // only support delivery to the open transport. Neither proves somebody read it.
      const same=()=>s.client===recipient && !this._away(s) && epoch===(s.attentionEpoch||0);
      const send=payload=>same() && this._toClient(s,payload)!==false;
      const turn = inbox?.turn || makeId('say');
      if (card) {
        const c = await this.mind.card(card).catch(() => null);
        if (c && !send({t:'card',turn,card:c})) continue;
      }
      if (inbox && (s.hidden||s.noticeHidden||!inbox.current())) continue;
      if (inbox && s.noticeReceipts) {
        let ticket;
        const received=await postNotice(s,turn,text,payload=>{
          ticket=payload.receipt;
          return send(payload);
        });
        if(!received || !same() || recipient.readyState!==1 || s.hidden || s.noticeHidden || !inbox.current()){
          // Remove a provisional caption if the user turned away, cancelled,
          // or changed the event in the short interval before acknowledgement.
          if(ticket && s.client===recipient)this._toClient(s,{t:'notice_state',turn,ticket,keep:false});
          continue;
        }
        if(!send({t:'notice_state',turn,ticket,keep:true}))continue;
      } else {
        if (!send({t:'reply_delta',turn,text})) continue;
        if (!send({t:'reply_done',turn,text,proactive:true})) continue;
      }
      delivered++;
      if (this.persist.quiet || this._away(s) || this._namesOnly(s)) continue;
      s.announcement = { turn, text };
      s.lastReply = text;
      for (const part of String(text).split(/(?<=[。！？])/).map((x) => speakable(x)).filter(Boolean)) {
        this._toVoice({ t: 'say', session: s.id, turn, text: part });
      }
      this._toVoice({ t: 'turn_end', session: s.id, turn, brief });
    }
    if (delivered) this.lastAnnounce = { at: Date.now(), text: String(text) };
    return delivered;
  }

  busy() {
    if (!this.linkReady) return false;
    return [...this.sessions.values()].some((s) => s.client && (s.voiceState === 'thinking' || s.voiceState === 'speaking' || (s.voiceState === 'listening' && Date.now() - (s.lastActiveAt || 0) < 6000)));
  }

  /** 你这会儿正在用贾维斯（已经被唤醒，还没回到待机）。 */
  inUse() {
    return [...this.sessions.values()].some((s) => !this._away(s) && s.client && s.voiceState && s.voiceState !== 'standby');
  }

  // ── 数据板：开着的时候，数据一变就重新推 ─────────────────────────────────
  _onMetrics(s, msg) {
    const active = s?.active;
    if (active && active.turn === msg.turn) {
      if (typeof msg.firstAudioIsFiller==='boolean') active.firstAudioIsFiller=msg.firstAudioIsFiller;
      active.audio = { speechEndToFirstAudioMs: msg.speechEndToFirstAudioMs, commitToFirstAudioMs: msg.commitToFirstAudioMs, ttsFirstAudioMs: msg.ttsFirstAudioMs, engine: msg.engine };
      this._recordTurn(s, active);
    }
  }

  _recordTurn(s, active) {
    if (active.recorded || !active.result) return;
    if ((active.said.length || active.held) && !active.quiet && !active.interrupted && !active.playedOut) {
      if (!active.audio) return;
      if (active.source==='voice' && typeof active.firstAudioIsFiller==='boolean' &&
          active.said.length && !active.contentAudio) return;
    }
    active.recorded = true;
    const vm = active.voiceMeta || {};
    const row = {
      at: new Date().toISOString(),
      source: active.source,
      chars: active.text.length,
      speculative: active.speculative,
      specLeadMs: active.specLeadMs || 0,
      asrMs: vm.asrMs ?? null,
      speechEndToCommitMs: vm.speechEndToCommitMs ?? null,
      commitToFirstSentenceMs: active.firstSayAt ? active.firstSayAt - active.startedAt : null,
      quiet: active.quiet || undefined,
      blockedByMic: active.blockedByMic || undefined,
      firstAudioIsFiller: active.firstAudioIsFiller,
      speechEndToContentPacketMs: active.source==='voice' ? active.contentAudio?.speechEndToContentPacketMs ?? null : null,
      queuedAheadMs: active.source==='voice' ? active.contentAudio?.queuedAheadMs ?? null : null,
      heldPhrase: active.held || null, // 有过渡语时，“说完→第一声”量到的是过渡语，不是回答本身
      llmFirstTokenMs: active.result.firstTokenMs,
      ttsFirstAudioMs: active.audio?.ttsFirstAudioMs ?? null,
      speechEndToFirstAudioMs: active.source === 'voice' ? active.audio?.speechEndToFirstAudioMs ?? null : null,
      channel: active.result.channel,
      model: active.result.model,
      tts: active.audio?.engine ?? null,
      interrupted: Boolean(active.interrupted),
      intent: active.result.intent,
      cacheRead: active.result.usage?.cacheRead ?? null,
    };
    this.metrics.push(row);
    if (this.metrics.length > 200) this.metrics.shift();
    this._toClient(s, { t: 'turn_metrics', turn: active.turn, ...row });
  }

  metricsSummary() {
    const rows = this.metrics.filter((r) => r.speechEndToFirstAudioMs != null);
    const sorted = rows.map((r) => r.speechEndToFirstAudioMs).sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
    const content=this.metrics.map(r=>r.speechEndToContentPacketMs).filter(Number.isFinite).sort((a,b)=>a-b);
    const mid=Math.floor(content.length/2);
    return { turns: this.metrics.length, voiceTurns: rows.length, contentTurns:content.length,
      medianSpeechEndToContentPacketMs:content.length ? (content[mid]+content[Math.floor((content.length-1)/2)])/2 : null,
      medianSpeechEndToFirstAudioMs: median, maxLoopLagMs: this.lagMaxMs, playback: this.playback.slice(-12), recent: this.metrics.slice(-12) };
  }

}
