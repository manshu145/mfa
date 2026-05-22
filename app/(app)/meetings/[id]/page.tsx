import { notFound } from 'next/navigation';

import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { MeetingDetail } from '@/components/meetings/meeting-detail';
import {
  getMeetingById,
  getTranscript,
  listActionItems,
} from '@/src/db/queries/meetings';
import { getActiveOrgId } from '@/src/lib/auth/active-org';
import { requireSessionUser } from '@/src/lib/auth/session';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function MeetingDetailPage({ params }: PageProps) {
  const { id } = await params;
  const user = await requireSessionUser();

  let orgId: string | null = null;
  try {
    orgId = await getActiveOrgId(user.id);
  } catch {
    orgId = null;
  }
  if (!orgId) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>No active organization</CardTitle>
            <CardDescription>
              You need to be a member of an organisation to view meetings.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  let meeting;
  let transcript: Awaited<ReturnType<typeof getTranscript>> = [];
  let items: Awaited<ReturnType<typeof listActionItems>> = [];
  let lookupError: string | null = null;

  try {
    meeting = await getMeetingById(orgId, id);
    if (meeting) {
      transcript = await getTranscript(orgId, id);
      items = await listActionItems(orgId, { meetingId: id });
    }
  } catch (err) {
    lookupError = err instanceof Error ? err.message : 'Lookup failed.';
  }

  if (lookupError) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>Could not load meeting</CardTitle>
            <CardDescription>{lookupError}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (!meeting) {
    notFound();
  }

  return (
    <MeetingDetail
      meeting={{
        id: meeting.id,
        title: meeting.title,
        status: meeting.status,
        summary: meeting.summary,
        audioUrl: meeting.audioUrl,
        createdAt:
          meeting.createdAt instanceof Date
            ? meeting.createdAt.toISOString()
            : (meeting.createdAt as unknown as string),
      }}
      transcript={transcript.map((s) => ({
        id: s.id,
        speaker: s.speaker,
        text: s.text,
        startMs: s.startMs,
      }))}
      actionItems={items.map((it) => ({
        id: it.id,
        title: it.title,
        description: it.description,
        status: it.status,
        linkedTaskId: it.linkedTaskId,
      }))}
    />
  );
}
