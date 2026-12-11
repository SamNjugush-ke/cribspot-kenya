// frontend/src/lib/mpesaCodes.ts — W7h (A-65): M-PESA result codes in words for admins (support). The code itself
// stays visible next to the words; guests only ever see the plain reason the API gives them.
const WORDS: Record<string, string> = {
  '0': 'Paid',
  '1': 'Balance too low',
  '17': 'Blocked by an M-PESA limit',
  '1001': 'Another M-PESA payment was in progress',
  '1019': 'The transaction expired',
  '1025': 'M-PESA could not send the prompt',
  '1032': 'Cancelled by the payer',
  '1037': 'Phone could not be reached in time',
  '1038': 'No answer from the phone',
  '2001': 'Wrong M-PESA PIN',
  '4999': 'Still being processed',
  '9999': 'M-PESA could not send the prompt',
};

/** "Cancelled by the payer", or M-PESA's own description, or a generic line — never only a number. */
export function mpesaWords(code: string | number | null | undefined, description?: string | null): string {
  const k = code === null || code === undefined ? '' : String(code);
  return WORDS[k] ?? (description?.trim() || (k ? 'M-PESA answered with another result' : 'No answer yet'));
}
