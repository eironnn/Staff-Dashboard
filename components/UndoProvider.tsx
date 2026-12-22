'use client';

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { clearLastChange, undoLastChange } from '@/lib/actions';

// Phase C — persistent "Undo last change" store.
//
// The toast (components/UndoToast.tsx) registers every mutation's undo
// here when it appears, and registration SURVIVES the toast expiring:
// the shell control (SideNav on desktop, TopBar on mobile) keeps the
// same undo closure until it is used or superseded by a newer change.
// A missed/expired toast is therefore never final. All three undo layers
// (toast, shell control, per-item Bring-back buttons) call the same
// dedicated reverse action; this store only holds the latest closure.
//
// 2026-12-22: the offer also survives a HARD REFRESH. Every forward
// mutation records a serializable inverse descriptor server-side
// (lib/actions.ts recordInverse); the shell layout seeds this provider
// with its label per request. In-session the closure runs (instant local
// state update); after a refresh there is no closure, so runLast
// dispatches the descriptor server-side and refreshes the route.

export interface LastChange {
  label: string;
  /** In-session undo closure. Absent when seeded from the server
   * descriptor after a hard refresh. */
  undo?: () => void | Promise<void>;
}

export type RunLastResult = { ok: true } | { ok: false; error: string };

interface UndoContextValue {
  last: LastChange | null;
  register: (change: LastChange) => void;
  runLast: () => Promise<RunLastResult>;
  clear: () => void;
}

const UndoContext = createContext<UndoContextValue | null>(null);

export function UndoProvider({
  children,
  initialLast = null,
}: {
  children: ReactNode;
  /** Label of the server-persisted descriptor, seeded by the shell
   * layout per request so the control survives a hard refresh. */
  initialLast?: { label: string } | null;
}) {
  const router = useRouter();
  const [last, setLast] = useState<LastChange | null>(initialLast);

  const register = useCallback((change: LastChange) => {
    setLast(change);
  }, []);

  const clear = useCallback(() => {
    setLast(null);
    // Consume the server descriptor too, so a refresh cannot resurrect
    // an undo that was already used in-session.
    void clearLastChange();
  }, []);

  const runLast = useCallback(async (): Promise<RunLastResult> => {
    const change = last;
    if (!change) return { ok: false, error: 'Nothing to undo.' };
    setLast(null);
    if (change.undo) {
      void clearLastChange();
      try {
        await change.undo();
      } catch (e) {
        // e.g. capability revoked since the change: report, don't crash.
        return {
          ok: false,
          error: e instanceof Error ? e.message : 'That change cannot be undone anymore.',
        };
      }
      return { ok: true };
    }
    // Post-refresh path: dispatch the persisted descriptor server-side.
    const res = await undoLastChange();
    if (res.ok) router.refresh();
    return res;
  }, [last, router]);

  return (
    <UndoContext.Provider value={{ last, register, runLast, clear }}>
      {children}
    </UndoContext.Provider>
  );
}

/** Null-safe hook: pages outside the provider (none in the app shell)
 * get a no-op registration instead of a crash. */
export function useUndo(): UndoContextValue {
  const ctx = useContext(UndoContext);
  if (!ctx) {
    return {
      last: null,
      register: () => undefined,
      runLast: async () => ({ ok: false, error: 'Nothing to undo.' }),
      clear: () => undefined,
    };
  }
  return ctx;
}
