'use client';

import { useEffect, useRef } from 'react';
import { useUndo } from './UndoProvider';

// Undo toast: visible feedback after a consequential action, 8s to revert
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
    <div role="status" className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-50 mx-auto w-fit max-w-[calc(100vw-2rem)] lg:bottom-8">
      <div
        className="glass-panel cp-fade-in flex items-center gap-3 px-4 py-3"
      >
        <span className="t-subheadline min-w-0 [overflow-wrap:anywhere]" style={{ color: 'var(--espresso)' }}>
          {message}
        </span>
        {onUndo ? (
          <button
            type="button"
            onClick={handleUndo}
            className="pressable t-subheadline min-h-[44px] min-w-[44px] shrink-0 px-2 font-bold underline"
            style={{ color: 'var(--terracotta-text)' }}
          >
            Undo
          </button>
        ) : null}
      </div>
    </div>
  );
}
