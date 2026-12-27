import { useLayoutEffect, useRef } from 'react';

// 原生模态层让背景不可交互。显式循环焦点，避免 Tab 跳到浏览器工具栏。
export function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement;
    // 连按 Esc 时浏览器可能直接关闭模态层。忽略重新打开后才到达的旧事件。
    const closed = () => {
      if (!dialog.open) onClose();
    };
    dialog.addEventListener('close', closed);
    dialog.showModal();
    dialog.querySelector('h2')?.focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const stops = Array.from(dialog.querySelectorAll<HTMLElement>('button:enabled, input:enabled, summary, a[href], [tabindex]'))
        .filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
      const first = stops[0], last = stops[stops.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last) || !stops.includes(document.activeElement as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    dialog.addEventListener('keydown', trap);
    return () => {
      dialog.removeEventListener('keydown', trap);
      dialog.removeEventListener('close', closed);
      if (dialog.open) dialog.close();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, [onClose]);
  return ref;
}
