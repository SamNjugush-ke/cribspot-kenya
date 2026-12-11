// backend/src/modules/stays/outbox.ts — notification outbox (A-49, §16.5). Rows are written in the same
// transaction as the change they report; a unique dedupeKey makes retries and re-runs harmless.
import { OutboxChannel, Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export type Note = { key: string; userId: string; title: string; body: string; link?: string };

/** One in-app and one email row per recipient; an existing dedupeKey is skipped (no duplicates). */
export async function enqueue(tx: Tx, notes: Note[]) {
  const data = notes.flatMap((n) =>
    [OutboxChannel.IN_APP, OutboxChannel.EMAIL].map((channel) => ({
      dedupeKey: `${n.key}:${n.userId}:${channel}`,
      userId: n.userId,
      channel,
      title: n.title.slice(0, 200),
      body: n.body.slice(0, 2000),
      link: n.link ?? null,
    }))
  );
  if (data.length) await tx.notificationOutbox.createMany({ data, skipDuplicates: true });
}
