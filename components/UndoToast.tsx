'use client';

import { useEffect, useRef } from 'react';
import { useUndo } from './UndoProvider';

// Undo toast (.toast/.toast-undo in the exact HTML): visible feedback after a consequential action, 8s to revert
// (Phase C: up from 5s). Mounting also registers the undo with the
// persistent shell control, so expiry of this toast never makes the
// change final — the shell's "Undo last change" keeps it until used or
// superseded by a newer change.
//
// Error/info toasts pass NO onUndo: they render without an Undo button
// and register nothing, so they can never clobber the shell control's
// real undo offer (2026-12-22 audit item 7).
export function UndoToast({
  message,
  onUndo,
  onDone,
}: {
  message: string;
  onUndo?: () => void;
  onDone: () => void;
}) {
  const { register, clear } = useUndo();
  // Latest onUndo via ref: the registered shell closure always calls the
  // current handler (pages rebuild it every render), even when the toast
  // text is identical to the previous toast's.
  const onUndoRef = useRef(onUndo);
  useEffect(() => {
    onUndoRef.current = onUndo;
  });

  useEffect(() => {
    if (!onUndoRef.current) return; // error/info toast: never registers
    register({
      label: message,
      undo: () => {
        clear();
        onUndoRef.current?.();
      },
    });
    // Register once per toast appearance; the ref keeps the handler fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);

  useEffect(() => {
    const t = setTimeout(onDone, 8000);
    return () => clearTimeout(t);
  }, [onDone]);

  // Toast Undo and shell Undo are the same action: either path clears
  // the registration so the change cannot be undone twice.
  const handleUndo = () => {
    clear();
    onUndoRef.current?.();
  };

  return (
    <div
      role="status"
      className="fixed bottom-[calc(84px+env(safe-area-inset-bottom))] left-1/2 z-[100] flex min-h-[50px] w-max max-w-[min(90vw,540px)] text-center min-[621px]:max-w-[min(92vw,540px)] min-[621px]:text-left -translate-x-1/2 items-center gap-3 rounded-[11px] border border-[var(--glass-line,var(--line))] bg-[var(--sidebar,var(--panel,var(--surface)))] px-[14px] py-[10px] text-[12px] font-[760] leading-[1.4] text-[var(--sidebar-text,var(--text,var(--ink)))] shadow-[0_12px_30px_rgba(0,0,0,.25)] [backdrop-filter:var(--glass-blur)] min-[621px]:bottom-6"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{message}</span>
      {onUndo ? (
        <button
          type="button"
          onClick={handleUndo}
          className="inline-flex min-h-[44px] shrink-0 items-center border-l border-[rgba(255,255,255,.22)] py-[2px] pl-3 pr-0 text-[12px] font-[850] text-[#ffd6af] underline underline-offset-[3px] transition-[color,transform] duration-150 hover:text-white active:scale-[.98]"
        >
          Undo
        </button>
      ) : null}
    </div>
  );
}
