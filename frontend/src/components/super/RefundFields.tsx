'use client';
// CF-1 (A-53): when CribSpot cancels a booking the guest had paid for, record the refund due. With a reversal
// reference the guest is asked at once to confirm it; without one the host is asked to send it and record
// the reference. CribSpot never moves the money.
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export type RefundDraft = { on: boolean; amount: string; reference: string; /** W6 (A-59): paid through CribSpot — the refund must be chosen. */ collected?: boolean; totalKes?: number };
export const emptyRefund = (totalKes = 0, collected = false): RefundDraft => ({ on: collected, amount: totalKes ? String(totalKes) : collected ? '0' : '', reference: '', collected, totalKes });

/** Returns the API body part, or an error message. */
export function refundBody(r: RefundDraft): { refund?: { amountKes: number; reversalReference?: string } } | string {
  if (r.collected) {
    const amountKes = Number(r.amount);
    if (r.amount.trim() === '' || !Number.isInteger(amountKes) || amountKes < 0 || amountKes > (r.totalKes ?? 0)) return `Choose the refund in whole shillings, from 0 to KES ${(r.totalKes ?? 0).toLocaleString('en-KE')}.`;
    return { refund: { amountKes } };
  }
  if (!r.on) return {};
  const amountKes = Number(r.amount);
  if (!Number.isInteger(amountKes) || amountKes < 1) return 'Enter the refund in whole shillings (at least KES 1).';
  const ref = r.reference.trim();
  if (ref && !/^[A-Za-z0-9-]{6,40}$/.test(ref)) return 'The reversal reference has 6–40 letters or digits.';
  return { refund: { amountKes, ...(ref ? { reversalReference: ref } : {}) } };
}

export function RefundFields({ value, onChange, idPrefix }: { value: RefundDraft; onChange: (v: RefundDraft) => void; idPrefix: string }) {
  if (value.collected) {
    const total = value.totalKes ?? 0;
    const n = Number(value.amount);
    const keeps = Number.isInteger(n) && n >= 0 && n <= total ? total - n : null;
    return (
      <div className="space-y-2 rounded-lg border p-3" data-testid="collected-refund">
        <Label htmlFor={`${idPrefix}-amt`}>Refund to the guest (KES, 0 to {total.toLocaleString('en-KE')})</Label>
        <Input id={`${idPrefix}-amt`} inputMode="numeric" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value.replace(/[^0-9]/g, '') })} />
        <p className="text-xs text-muted-foreground">
          The guest paid KES {total.toLocaleString('en-KE')} through CribSpot. CribSpot sends the refund from the payment it holds (refund queue).
          {keeps !== null ? ` The host keeps KES ${keeps.toLocaleString('en-KE')}, less CribSpot's fee recomputed on it, released on the usual date.` : ''}
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} className="h-4 w-4 accent-[#004AAD]" /> The guest had paid: record a refund
      </label>
      {value.on && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${idPrefix}-amt`}>Refund due (KES)</Label>
            <Input id={`${idPrefix}-amt`} inputMode="numeric" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value.replace(/[^0-9]/g, '') })} />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-ref`}>Reversal reference (if already sent)</Label>
            <Input id={`${idPrefix}-ref`} maxLength={40} value={value.reference} onChange={(e) => onChange({ ...value, reference: e.target.value })} />
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2">Without a reference, the host is asked to send the refund and record it. The guest then confirms receipt.</p>
        </div>
      )}
    </div>
  );
}
