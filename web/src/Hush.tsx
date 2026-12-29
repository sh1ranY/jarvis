/** 闭嘴：不想听就按一下。正在说的马上停，之后只出字，照样听你说话；再按一下恢复。 */
export function Hush({ quiet, speaking, onToggle, flat }: { flat?: boolean; quiet: boolean; speaking: boolean; onToggle: () => void }) {
  return (
    <button className={flat ? 'hush glass-flat' : 'hush glass'} data-tint={speaking && !quiet || undefined} aria-pressed={quiet} data-on={quiet ? '1' : undefined} data-speaking={speaking && !quiet ? '1' : undefined} onClick={onToggle} title={quiet ? '让它重新出声（M）' : '只出字，不出声，照样听你说话（M）'}>
      <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden>
        <path d="M3.5 8v4h2.8l3.7 3V5L6.3 8z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        {quiet ? (
          <path d="M13 8l4 4m0-4l-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        ) : (
          <path d="M13 7.5a3.5 3.5 0 010 5M15 5.5a6.4 6.4 0 010 9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        )}
      </svg>
      {quiet ? <span>已闭嘴<span className="hush-help">，点一下恢复说话</span></span> : '闭嘴'}
    </button>
  );
}
