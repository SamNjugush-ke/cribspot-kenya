'use client';
// A reason (and optionally an end date) for an admin action — suspensions, cancellations. Reasons are
// shown to the affected people and kept in the audit log, so they are required (3–1,000 characters).
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RefundFields, emptyRefund, refundBody, type RefundDraft } from '@/components/super/RefundFields';

export function AdminReasonDialog(p: {
  open: boolean;
  title: string;
  description: string;
  submit: string;
  withUntil?: boolean;
  destructive?: boolean;
  /** CF-1: offer "the guest had paid: record a refund", prefilled with this total. */
  refundTotalKes?: number;
  /** W6 (A-59): the booking was paid through CribSpot — the refund (0 to the total) must be chosen. */
  refundCollected?: boolean;
  onClose: () => void;
  onSubmit: (reason: string, until?: string, extra?: { refund?: { amountKes: number; reversalReference?: string } }) => Promise<string | null>;
}) {
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refund, setRefund] = useState<RefundDraft>(emptyRefund());
  useEffect(() => {
    if (p.open) {
      setReason('');
      setUntil('');
      setErr(null);
      setRefund(emptyRefund(p.refundTotalKes, !!p.refundCollected));
    }
  }, [p.open, p.refundTotalKes, p.refundCollected]);
  return (
    <Dialog open={p.open} onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{p.title}</DialogTitle>
          <DialogDescription>{p.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="ar-reason">Reason</Label>
            <Textarea id="ar-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {p.withUntil && (
            <div>
              <Label htmlFor="ar-until">Until (leave empty for no end date)</Label>
              <Input id="ar-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            </div>
          )}
          {p.refundTotalKes !== undefined && <RefundFields value={refund} onChange={setRefund} idPrefix="ar" />}
          {err ? (
            <p className="text-sm text-red-700" role="alert">
              {err}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={p.onClose}>
            Cancel
          </Button>
          <Button
            variant={p.destructive ? 'destructive' : 'default'}
            disabled={reason.trim().length < 3 || busy}
            onClick={async () => {
              const extra = refundBody(refund);
              if (typeof extra === 'string') return setErr(extra);
              setBusy(true);
              setErr(await p.onSubmit(reason.trim(), until ? new Date(`${until}T23:59:59+03:00`).toISOString() : undefined, extra));
              setBusy(false);
            }}
          >
            {busy ? 'Saving…' : p.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
