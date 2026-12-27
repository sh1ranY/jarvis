import { useCallback, useEffect, useState } from 'react';

interface Device {
  id: string;
  name: string;
  pairedAt: string;
  lastSeen: string;
}

interface Status {
  devices: Device[];
  waiting: boolean;
  locked: boolean;
}

interface Offer {
  digits: string;
  until: number;
  urls: string[];
  before: string[];
}

const day = (at: string | Date) => new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** 配对别的设备，看看配过哪些，取消。只在这台 Mac 上出现：别的设备问 /api/devices 会被拒绝。 */
export function Devices() {
  const [status, setStatus] = useState<Status | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [left, setLeft] = useState(0);
  const [note, setNote] = useState('');

  const load = useCallback(async (): Promise<Status | null> => {
    const r = await fetch('/api/devices').catch(() => null);
    if (!r?.ok) return null;
    const s = await r.json();
    setStatus(s);
    return s;
  }, []);

  useEffect(() => void load(), [load]);

  // 码亮着的时候每秒看一眼：配上了、过期了，还是被猜错太多次作废了
  useEffect(() => {
    if (!offer) return;
    const look = async () => {
      setLeft(Math.max(0, Math.ceil((offer.until - Date.now()) / 1000)));
      const s = await load();
      if (!s || s.waiting) return;
      const fresh = s.devices.find((d) => !offer.before.includes(d.id));
      setNote(
        fresh
          ? `配好了：${fresh.name}。`
          : s.locked
            ? '连着输错 5 次，这个码作废了，等 1 分钟再要新的。不是你输的话，就是同一个网络里有别人在试。'
            : '这个码过期了，要用就再点一次。'
      );
      setOffer(null);
    };
    look();
    const timer = window.setInterval(look, 1000);
    return () => window.clearInterval(timer);
  }, [offer, load]);

  if (!status) return null;

  const ask = async () => {
    const r = await fetch('/api/devices/code', { method: 'POST' })
      .then((r) => r.json())
      .catch(() => null);
    setNote(r?.code ? '' : r ? '刚才连着输错了 5 次，等 1 分钟再点。' : '没连上后台，再点一次。');
    if (r?.code) setOffer({ ...r.code, urls: r.urls, before: status.devices.map((d) => d.id) });
  };

  const drop = async (id: string) => {
    await fetch(`/api/devices/${id}`, { method: 'DELETE' }).catch(() => {});
    setNote('');
    load();
  };

  return (
    <section>
      <h4>手机和别的设备</h4>
      {status.devices.map((d) => (
        <div key={d.id} className="device">
          <div>
            {d.name}
            <small>
              {day(d.pairedAt)}配对，{day(d.lastSeen) === day(new Date()) ? '今天' : day(d.lastSeen)}打开过
            </small>
          </div>
          <button className="job-btn glass-flat" onClick={() => drop(d.id)}>
            取消配对
          </button>
        </div>
      ))}
      {offer ? (
        <>
          <output className="pair-code">
            {offer.digits.slice(0, 3)} {offer.digits.slice(3)}
          </output>
          <p className="hint">
            在手机上打开 <b>{offer.urls[0]}</b>，填这 6 位数。还剩 {clock(left)}。
          </p>
          {offer.urls[1] && (
            <p className="hint">
              打不开就用 <b>{offer.urls[1]}</b>。这个地址换了网络会变，变了要重新配。
            </p>
          )}
        </>
      ) : (
        <>
          <button className="job-btn glass-flat" onClick={ask}>
            配对新设备
          </button>
          <p className="hint" role="status">
            {note || '配对过的设备能聊天、查资料，不能让贾维斯动手或看屏幕。没配对的什么都看不到。'}
          </p>
        </>
      )}
    </section>
  );
}
