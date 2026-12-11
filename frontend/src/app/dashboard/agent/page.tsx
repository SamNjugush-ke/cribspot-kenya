'use client';
// frontend/src/app/dashboard/agent/page.tsx — agent overview (rebuilt to the approved design in W7e, A-65, board
// DashAgent). Replaces the former "Metric —" placeholders with real data: the profile status and its completeness
// (derived on the client from GET /api/agents/me/profile), and the inbox (GET /messages/threads).
import Link from 'next/link';
import { useEffect, useState } from 'react';
import Guard from '@/components/auth/Guard';
import { apiGet } from '@/lib/api';
import { dateTimeLabel } from '@/lib/format';
import { useSessionUser } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { EmptyState, PageHeader, SectionCard, SectionSkeleton, StatTile, StatusPill } from '@/components/dashboard/blocks';
import { agentStatusWords, profileCompleteness, type AgentProfile } from '@/components/dashboard/agentProfile';

type Thread = { id: string; subject: string | null; updatedAt: string; unread: number; messages?: { content: string }[] };

export default function AgentHome() {
  const user = useSessionUser();
  const [profile, setProfile] = useState<AgentProfile | null | undefined>(undefined);
  const [threads, setThreads] = useState<Thread[] | null>(null);
  useEffect(() => {
    apiGet<AgentProfile | null>('/agents/me/profile').then((r) => setProfile(r.ok ? r.data ?? null : null));
    apiGet<Thread[]>('/messages/threads', { params: { type: 'DIRECT' } }).then((r) => setThreads(r.ok && Array.isArray(r.data) ? r.data : []));
  }, []);

  const firstName = (user?.name || '').split(' ')[0];
  const done = profileCompleteness(profile);
  const status = agentStatusWords(profile);
  const unread = (threads ?? []).reduce((s, t) => s + (t.unread || 0), 0);

  return (
    <Guard allowed={['AGENT']}>
      <PageHeader
        title={firstName ? `Hello, ${firstName}` : 'Agent overview'}
        description="Your agent profile and your messages."
        actions={
          <Button asChild>
            <Link href="/dashboard/agent/settings">Edit your profile</Link>
          </Button>
        }
      />
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatTile label="Profile status" value={profile === undefined ? '…' : <StatusPill tone={status.tone}>{status.label}</StatusPill>} hint={profile === undefined ? undefined : status.text} />
          <StatTile label="Profile complete" value={profile === undefined ? '…' : `${done.percent}%`} hint={done.missing.length ? `Missing: ${done.missing.join(', ')}` : 'Every detail is filled in.'} href="/dashboard/agent/settings" />
          <StatTile label="Unread messages" value={threads ? unread : '…'} href="/dashboard/messages" />
        </div>
        {profile !== undefined && done.percent < 100 ? (
          <div className="flex flex-col gap-1.5 rounded-[18px] border border-[#E8EBF0] bg-white p-5">
            <div className="flex justify-between text-sm font-semibold">
              <span>Complete your profile</span>
              <span>{done.percent}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#EEF1F5]" role="progressbar" aria-label="Profile completeness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={done.percent}>
              <div className="h-full rounded-full bg-[#004AAD]" style={{ width: `${done.percent}%` }} />
            </div>
          </div>
        ) : null}
        <SectionCard title="Inbox" href="/dashboard/messages" linkLabel="Open inbox" id="agent-inbox">
          {!threads ? (
            <SectionSkeleton lines={3} />
          ) : threads.length ? (
            <ul className="flex flex-col">
              {threads.slice(0, 6).map((t) => (
                <li key={t.id} className="flex items-center gap-3 border-t border-[#F0F2F5] py-2.5 first:border-t-0">
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm">{t.subject || 'Conversation'}</strong>
                    <span className="block truncate text-sm text-[#5F6673]">{t.messages?.[0]?.content ?? ''}</span>
                  </span>
                  <span className="text-xs text-[#5F6673]">{dateTimeLabel(t.updatedAt)}</span>
                  {t.unread ? <span className="rounded-full bg-[#EAF3FE] px-2 py-px text-xs font-bold text-[#004AAD]">{t.unread} new</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No messages yet" text="Messages from customers and CribSpot appear here." />
          )}
        </SectionCard>
      </div>
    </Guard>
  );
}
