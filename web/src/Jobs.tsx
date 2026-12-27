import { useEffect, useState } from 'react';
import { rt } from './rt';
import type { Job, JobsCard } from './types';

const STATE: Record<Job['state'], string> = {
  queued: '马上开始',
  running: '在做',
  awaiting_approval: '等你点头',
  completed: '做完了',
  failed: '没做成',
  cancelled: '停了',
};

const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} 秒` : `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`);
const home = (p: string) => p.replace(/^\/Users\/[^/]+/, '~');

function Output({ job, file }: { job: Job; file: Job['changed'][number] }) {
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const { artifact, index, path, how } = file;
  const primary = path === job.primaryArtifact?.path;
  const url = `/api/artifacts/${encodeURIComponent(job.id)}/${index}`;
  const act = async (action: 'open' | 'reveal') => {
    setError('');
    try {
      const response = await fetch(`${url}/${action}`, { method: 'POST' });
      if (!response.ok) throw new Error();
    } catch {
      setError('操作失败，请在本机确认文件仍可访问。');
    }
  };
  return (
    <li title={home(path)}>
      <span>{primary ? '主要成品 · ' : ''}{how}</span>
      {primary ? home(path) : path.split('/').pop()}
      {artifact && (
        <div className="job-actions">
          {(artifact.previewable || /\.(md|txt)$/i.test(path)) && <button className="job-btn glass-flat" aria-expanded={preview} onClick={() => setPreview(!preview)}>{preview ? '收起' : '预览'}</button>}
          {artifact.openable && <button className="job-btn glass-flat" onClick={() => act('open')}>打开</button>}
          <button className="job-btn glass-flat" onClick={() => act('reveal')}>在访达里看</button>
        </div>
      )}
      {preview && artifact && (artifact.type === 'image'
        ? <img className="job-preview" alt={home(path)} src={url + '/preview'} />
        : <iframe className="job-preview" title={home(path)} sandbox={artifact.type === 'html' ? '' : undefined} src={url + '/preview'} />)}
      {error && <p role="alert" className="job-error">{error}</p>}
    </li>
  );
}

function JobRow({ job, now }: { job: Job; now: number }) {
  const working = job.state === 'queued' || job.state === 'running';
  const [all, setAll] = useState(false);
  const files = [...job.changed].sort((a, b) => Number(b.path === job.primaryArtifact?.path) - Number(a.path === job.primaryArtifact?.path));
  const time = working ? now - job.startedAt : job.ms;
  return (
    <li className="job" data-state={job.state}>
      <div className="job-head">
        <b>{job.who}</b>
        <span className="job-state">{STATE[job.state]}</span>
        {time ? <span className="dim">{took(time)}</span> : null}
        {working && (
          <button className="job-btn glass-flat" onClick={() => rt.job(job.id, 'cancel')}>
            停下
          </button>
        )}
      </div>
      <p className="job-title" title={job.title}>
        {job.title}
      </p>
      {working && job.doing && <p className="job-doing">{job.doing}</p>}
      {!working && job.spoken && <p className="job-result">{job.spoken}</p>}
      {job.error && job.error !== job.spoken && <p className="job-error">{job.error}</p>}
      {job.changed.length > 0 && (
        <ul className="job-files">
          {files.slice(0, all ? undefined : 3).map(f => <Output key={f.path} job={job} file={f} />)}
          {files.length > 3 && <li><button className="job-btn glass-flat" onClick={() => setAll(!all)}>{all ? '收起文件' : `还有 ${files.length - 3} 个`}</button></li>}
        </ul>
      )}
      {job.state === 'awaiting_approval' && (
        <div className="job-ask">
          {job.asks.map((a) => (
            <p key={a}>{a}</p>
          ))}
          <div>
            <button className="job-btn glass-flat" data-main onClick={() => rt.job(job.id, 'approve')}>
              同意
            </button>
            <button className="job-btn glass-flat" onClick={() => rt.job(job.id, 'reject')}>
              不要
            </button>
          </div>
        </div>
      )}
      {(job.detail || job.note) && !working && (
        <details className="stale">
          <summary>详细</summary>
          {job.note && <p className="dim small">{job.note}</p>}
          <p className="other-text">{job.detail}</p>
        </details>
      )}
    </li>
  );
}

/** 手头的活：谁在做、做到哪了、改了什么；要删、要发的在这里点头。 */
export function Jobs({ card }: { card: JobsCard }) {
  const [now, setNow] = useState(Date.now());
  const working = card.jobs.some((j) => j.state === 'queued' || j.state === 'running');
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [working]);
  return (
    <ul className="jobs">
      {card.jobs.map((j) => (
        <JobRow key={j.id} job={j} now={now} />
      ))}
      {!!card.archived?.length && (
        <li>
          <details className="stale">
            <summary>已收起的任务（{card.archived.length}）</summary>
            <ul className="jobs">
              {card.archived.map(j => <JobRow key={j.id} job={j} now={now} />)}
            </ul>
          </details>
        </li>
      )}
    </ul>
  );
}
