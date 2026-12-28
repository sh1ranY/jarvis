// Queue explicit local changes. File watching and private services stay with the host.
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {courseOf} from './courses.mjs';

const SETTLE_MS = 60_000; // 停止改动一分钟后再动手，免得边写边切
const GAP_MS = 5 * 60_000; // 两次同步至少隔这么久
export function scheduleFor(job,now,last=0,retry=0) {
  const academic=job.kind==='course';
  const debounce=academic?8000:SETTLE_MS;
  const silence=academic?45000:GAP_MS;
  // 连续下载几十份文件也有最长等待，后续事件再并入下一轮。
  const ready=Math.min(job.touched+debounce,job.first+(academic?45000:180000));
  return Math.max(0,Math.max(ready,last?last+silence:0,retry)-now);
}

export class LibraryKeeper {
  constructor({ dataDir, enabled = true, onChange = () => {}, onTextReady = () => {}, log = () => {}, launch=fork, roots=[] }) {
    Object.assign(this, { roots, dataDir, enabled, onChange, onTextReady, log });
    this.running = null;
    this.lastRunAt = 0;
    this.lastLine = '';
    this.launch=launch;
    this.pending=new Map();
    this.last={course:0,full:0};
    this.failures=0;
    this.retryAt=0;
  }

  touch(file='') {
    if(!this.enabled||this.closed)return;
    const academic=file&&courseOf({path:file}) &&
      this.roots.some(r=>['obsidian','course_doc'].includes(r.type)&&file.startsWith(r.root+'/'));
    this._queue(academic?'course':'full');
  }

  _queue(kind,when=Date.now()) {
    const old=this.pending.get(kind);
    this.pending.set(kind,{kind,first:old?.first??when,touched:when});
    this._plan();
  }

  _plan() {
    clearTimeout(this._settle);
    if (this.running||this.closed||!this.pending.size)return;
    const now=Date.now();
    const [job]=[...this.pending.values()].map(j=>({...j,wait:scheduleFor(j,now,this.last[j.kind],this.retryAt)}))
      .sort((a,b)=>a.wait-b.wait||Number(b.kind==='full')-Number(a.kind==='full'));
    this._settle=setTimeout(()=>this.run(job.kind==='course'?'课件已写入':'资料有变动',job.kind),job.wait);
    this._settle.unref?.();
  }

  run(why,kind='full') {
    if (!this.enabled||this.closed)return;
    if (this.running||Date.now()<this.retryAt) return this._queue(kind);
    clearTimeout(this._settle);
    const partial=kind==='course';
    this.pending.delete(kind);
    if(!partial) this.pending.delete('course');
    this.log('[资料库] 开始同步（'+why+'）');
    let child,summary,settled=false;
    const finish=(success)=>{
      if(settled)return;
      settled=true;
      this.running=null;
      if(this.closed)return;
      if(success&&summary) {
        const now=Date.now();
        this.failures=this.retryAt=0;
        this.last[kind]=this.lastRunAt=now;
        if (!partial) {
          this.last.course=now;
        } else if(!this.pending.has('full')) {
          // 课件已可查，下一次全量检查再补其他目录。
          this._queue('full',now+240000);
        }
        this.log('[资料库] 同步完成，收进 '+((summary.files?.ok||0)+(summary.scans?.ok||0))+' 份');
        this.onChange({kind,stage:'done'});
      }else{
        this.failures++;
        const delay=Math.min(1800000,30000*2**Math.min(6,this.failures-1));
        this.retryAt=Date.now()+delay;
        this.lastLine='同步未完成。';
        this.log('[资料库] '+this.lastLine+Math.ceil(delay/1000)+' 秒后重试。');
        this._queue(kind);
      }
      this._plan();
    };
    try {
      const file=fileURLToPath(new URL('./library-sync.mjs',import.meta.url));
      child=this.launch(file,partial?['--courses-only']:[],{execArgv:['--max-old-space-size=512'],
        env:{PATH:process.env.PATH, PYTHON:process.env.PYTHON, PYTHONDONTWRITEBYTECODE:'1'},
        stdio:['ignore','ignore','ignore','ipc']});
      this.running=child;
      child.on('message',m=>{
        if (this.closed||child!==this.running) return;
        if (m.t==='log') this.lastLine=m.line;
        if (m.t==='textReady' && partial) {
          this.lastLine='课件文字已可查。';
          this.onTextReady();
        }
        if (m.t==='done') summary=m.summary;
      });
      child.once('error',()=>finish(false));
      child.once('close',(code,signal)=>finish(code===0&&!signal));
      child.send({roots:this.roots,dataDir:this.dataDir});
    }catch{finish(false)}
  }

  close() {
    this.closed = true;
    clearTimeout(this._settle);
    this.pending.clear();
    this.running?.kill();
  }
}
