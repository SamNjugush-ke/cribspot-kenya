'use client';
// frontend/src/lib/feedback.tsx — the app's feedback primitives (W4-B2, §18): toasts and confirm dialogs.
// Replaces every window.alert / window.confirm (copy:check forbids them).
//   notify("Saved")                       → toast; error-like messages are shown as errors
//   await confirmAction({ title, ... })   → accessible confirm dialog; resolves true or false
// <FeedbackHost /> is mounted once in the root layout shell.

import { useEffect, useState } from 'react';
import { toast, Toaster } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const ERRORISH = /\b(fail(ed|ure)?|error|could not|couldn['’]t|unable|invalid|denied|not allowed|missing|required|too many|expired)\b/i;

/** A toast. Messages that read as errors are shown as errors. */
export function notify(message: unknown, kind?: 'success' | 'error' | 'info') {
  const text = typeof message === 'string' ? message : message instanceof Error ? message.message : String(message ?? '');
  const k = kind ?? (ERRORISH.test(text) ? 'error' : 'info');
  if (k === 'error') toast.error(text);
  else if (k === 'success') toast.success(text);
  else toast(text);
}

export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };
const listeners = new Set<(p: Pending) => void>();

/** Opens the confirm dialog; resolves true when confirmed, false when cancelled or dismissed. */
export function confirmAction(opts: ConfirmOptions | string): Promise<boolean> {
  const o: ConfirmOptions = typeof opts === 'string' ? { title: opts } : opts;
  if (!listeners.size) return Promise.resolve(false); // no host mounted: fail closed (never act unconfirmed)
  return new Promise((resolve) => listeners.forEach((l) => l({ ...o, resolve })));
}

export function FeedbackHost() {
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    const l = (p: Pending) => setPending(p);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <>
      <Toaster position="top-center" richColors closeButton toastOptions={{ duration: 5000 }} />
      <AlertDialog open={!!pending} onOpenChange={(open) => !open && close(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending?.title}</AlertDialogTitle>
            {pending?.description ? <AlertDialogDescription>{pending.description}</AlertDialogDescription> : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => close(false)}>{pending?.cancelLabel ?? 'Cancel'}</AlertDialogCancel>
            <AlertDialogAction
              className={cn(pending?.destructive && buttonVariants({ variant: 'destructive' }))}
              onClick={() => close(true)}
            >
              {pending?.confirmLabel ?? 'Confirm'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
