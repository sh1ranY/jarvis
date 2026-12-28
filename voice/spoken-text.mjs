// 只生成朗读副本，屏幕、会话历史仍保留 Markdown、原始链接和完整代码。
// 先消费结构，再找断句，避免开头与结尾位于不同 token 时把代码或链接念出来。
const tick='\x60';
export class SpeechMarkup {
  constructor() {this.mode='text';this.stash='';this.run=0;this.depth=0;this.staged='';}
  read(delta,finish=false) {
    let out='';
    const emit=s=>{out+=s};
    const label=()=>{
      const t=this.stash;this.stash='';
      if (!/^(?:(?:来源|参考|出处|S|ref)?\s*\d{1,4}(?:\s*[,，、-]\s*\d{1,4})*)$/i.test(t.trim()))
        emit(t);
    };
    const inline=()=>{
      const text=this.stash.trim();
      if(text.length<=80 && !/=>|[{};]|\b(?:curl|sudo|ssh|export|npm|git|python3?)\s/i.test(text))
        emit(text);
      else if (text) emit('这段代码');
      this.stash='';
    };
    for (const c of String(delta||'')) {
      if (this.mode==='fence') {
        this.run=c===this.mark?this.run+1:0;
        if(this.run>=3){this.mode='text';this.run=0;}
        continue;
      }
      if (this.mode==='ticks') {
        if(c===this.mark) {
          if(++this.run===3) {
            this.mode='fence';this.run=0;emit(' 代码见屏幕。');
          }
          continue;
        }
        if(this.mark===tick){this.mode='inline';this.width=this.run;}
        else {emit(this.mark.repeat(this.run));this.mode='text';}
        this.run=0;
      }
      if(this.mode==='inline') {
        if(c===tick) {if(++this.run===this.width){inline();this.mode='text';this.run=0;}}
        else if(c==='\n'){inline();emit(' ');this.mode='text';this.run=0;}
        else {this.run=0;if(this.stash.length<100)this.stash+=c;}
        continue;
      }
      if(this.mode==='link') {
        if(c==='(') this.depth++;
        if(c==='\n'||(c===')'&&--this.depth===0)){this.mode='text';if(c==='\n')emit(c);}
        continue;
      }
      if(this.mode==='bracket') {
        if (c===']'){label();this.mode='after';}
        else if(c==='\n'){label();emit(c);this.mode='text';}
        else if(this.stash.length<512)this.stash+=c;
        continue;
      }
      if(this.mode==='after') {
        this.mode='text';
        if(c==='('){this.depth=1;this.mode='link';continue;}
      }
      if(this.staged==='!') {if(c!=='[')emit('!');this.staged='';}
      if(c==='!'){this.staged='!';continue;}
      if(c==='['){this.mode='bracket';continue;}
      if(c===tick || c==='~'){this.mark=c;this.run=1;this.mode='ticks';continue;}
      emit(c);
    }
    if(finish) {
      if(this.mode==='bracket') label();
      if(this.mode==='inline' && this.run===0)inline();
      if(this.mode==='ticks'&&this.mark==='~') emit('~'.repeat(this.run));
      emit(this.staged);
      this.staged='';this.mode='text';this.run=0;this.stash='';
    }
    return out;
  }
}
export function cleanSpokenChunk(raw) {
  if(typeof raw!=='string'||!raw)return '';
  const out=raw
    .replace(/(?:https?:\/\/|file:\/\/|obsidian:\/\/|www\.)[^\s，。；？！、）】》<>“”]+/giu,' ')
    .replace(/(?:\/(?:Users|home|private|var|tmp|Volumes)\/|~\/|[a-z]:\\)[^\n，。！？；）】》<>"“”]+/giu,' ')
    .replace(/【(?:来源|证据|参考|出处|引用|资料)\s*[#：:]?\s*[\d,，、\s-]+】/g,' ')
    .replace(/(?:^|\n)\s*(?:#{1,6}\s+|[-*•>]\s+|\d{1,3}[.)]\s+)/g,' ')
    .replace(/[*_]{2}([^*_\n]+)[*_]{2}/g,'$1')
    .replace(/(^|[\s，。])\*([^*\n]+)\*/g,'$1$2')
    .replace(/[ \t]*\n+[ \t]*/g,' ')
    .replace(/\s+([，。！？；：、,.!?])/g,'$1')
    .replace(/\s+/g,' ').trim();
  return /[\p{L}\p{N}]/u.test(out)?out:'';
}
export function spokenCopy(raw) {
  if (typeof raw!=='string')return '';
  return cleanSpokenChunk(new SpeechMarkup().read(raw,true));
}

const digits='零一二三四五六七八九';
export function sayNumbers(text,year=new Date().getFullYear()) {
  return text
    .replace(/\b(CSCI|ENGR|MATH|EEE)\s?(\d{3})\b/gi,(_,a,n)=>a.toUpperCase()+' '+[...n].map(c=>digits[+c]).join(''))
    .replace(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g,(s,y,m,d)=>{
      const date=new Date(Date.UTC(+y,+m-1,+d));
      if(date.getUTCMonth()+1!==+m||date.getUTCDate()!==+d)return s;
      return (+y===year?'':y+'年')+(+m)+'月'+(+d)+'日';
    })
    .replace(/(?<![\d.:])(\d{1,4})\s*[:：]\s*(\d{1,4})(?:[:：](\d{2}))?(?![\d:])/g,(s,h,m,sec,offset,t)=>{
      const lead=t.slice(Math.max(0,offset-12),offset);
      if(/(?:比[例分值]?|配比|宽高比|ratio|稀释|坡度|赔率|等于)[^\s。！？，；]{0,5}\s*$/i.test(lead))return h+'比'+m;
      if(sec && /(?:视频|字幕|时间戳|回放|至)\s*$/.test(lead) && +m<60 && +sec<60)
        return (+h?(+h)+'小时':'')+(+m)+'分'+(+sec)+'秒';
      if(m.length!==2 || +h>23 || +m>59 || h.length>2 || (sec&&+sec>59))return s;
      if(/(?:视频|时长|进度|片段|播放到|时间戳|用时|音频|跳到)\s*$/.test(lead)&&!sec)return (+h)+'分'+(+m)+'秒';
      return (+h)+'点'+(m==='00'&&!sec?'':(+m)+'分')+(sec?(+sec)+'秒':'');
    })
    .replace(/([±+−-]?)(\d+(?:\.\d+)?)\s?%/g,(_,sign,n)=>(sign==='±'?'正负':sign==='+'?'正':sign?'负':'')+'百分之'+n)
    .replace(/(?<=\d)[~～](?=\d)/g,'到').replace(/\s{2,}/g,' ').trim();
}
