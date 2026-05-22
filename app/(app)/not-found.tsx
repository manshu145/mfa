import Link from 'next/link';

import { Button } from '@/components/ui/button';

export default function AppNotFound() {
  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center gap-6 px-6 text-center">
      <div>
        <p className="text-sm font-medium text-muted-foreground">404</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          We could not find that resource
        </h1>
        <p className="mt-2 text-muted-foreground">
          The item may have been deleted, or you may not have access to it.
        </p>
      </div>
      <div className="flex gap-2">
        <Button asChild>
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/meetings">Browse meetings</Link>
        </Button>
      </div>
    </main>
  );
}
