'use client';
// Dialog pieces shared by the guest and host reservation screens: a yes/no question and a written statement
// (disputes, missing refunds). They only collect input; the API decides and its message is shown.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export function YesNo({ legend, value, onChange, name }: { legend: string; value: boolean | null; onChange: (v: boolean) => void; name: string }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="mt-1 flex gap-4">
        {[true, false].map((v) => (
          <label key={String(v)} className="flex items-center gap-2 text-sm">
            <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} className="h-4 w-4 accent-[#004AAD]" /> {v ? 'Yes' : 'No'}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function StatementDialog({ open, title, description, submitLabel, onClose, send }: { open: boolean; title: string; description: string; submitLabel: string; onClose: () => void; send: (statement: string, evidence: string) => Promise<{ ok: boolean; error?: string }> }) {
  const [statement, setStatement] = useState('');
  const [evidence, setEvidence] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setStatement('');
      setEvidence('');
      setErr(null);
    }
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="stmt">What happened?</Label>
            <Textarea id="stmt" rows={5} maxLength={5000} value={statement} onChange={(e) => setStatement(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">At least 10 characters.</p>
          </div>
          <div>
            <Label htmlFor="evid">Evidence (optional)</Label>
            <Textarea id="evid" rows={3} maxLength={5000} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="For example M-PESA codes, dates and times." />
          </div>
          {err ? (
            <p className="text-sm text-red-700" role="alert">
              {err}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={statement.trim().length < 10 || busy}
            onClick={async () => {
              setBusy(true);
              const res = await send(statement.trim(), evidence.trim());
              setBusy(false);
              if (res.ok) onClose();
              else setErr(res.error || 'Not sent.');
            }}
          >
            {busy ? 'Sending…' : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
