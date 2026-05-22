import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { UploadForm } from '@/components/meetings/upload-form';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'New meeting | Memora',
};

export default function NewMeetingPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle>New meeting</CardTitle>
          <CardDescription>
            Upload an audio file (mp3, m4a, wav, webm; up to 25 MB) or paste a transcript. Memora
            will produce a summary and a list of action items.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <UploadForm />
        </CardContent>
      </Card>
    </div>
  );
}
