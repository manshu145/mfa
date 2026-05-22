import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { UploadForm } from '@/components/knowledge/upload-form';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Add to knowledge base | Memora',
};

export default function NewKnowledgePage() {
  return (
    <div className="mx-auto max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle>Add to knowledge base</CardTitle>
          <CardDescription>
            Upload a .txt or .md file (up to 2 MB) or paste text directly. Memora chunks the
            content, generates embeddings, and makes everything searchable in seconds.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <UploadForm />
        </CardContent>
      </Card>
    </div>
  );
}
