import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { KnowledgeChat } from '@/components/knowledge/chat';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Ask your second brain | Memora',
};

export default function KnowledgeChatPage() {
  return (
    <div className="mx-auto flex h-[calc(100vh-8rem)] max-w-4xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Ask your second brain</CardTitle>
          <CardDescription>
            Memora answers using only what is in your knowledge base. Every claim links back to
            a numbered citation. Open a document to scroll citations to their source chunk.
          </CardDescription>
        </CardHeader>
        <CardContent />
      </Card>
      <div className="flex-1 min-h-0">
        <KnowledgeChat />
      </div>
    </div>
  );
}
