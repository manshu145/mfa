'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';

/**
 * Route-group error boundary for the authenticated app shell. Renders a
 * recoverable error UI with a "Try again" button that calls
 * `router.refresh()` to re-fetch the failing server component instead of
 * the default Next.js `reset()` (which only re-mounts the boundary).
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main
      role="alert"
      className="flex min-h-[60vh] flex-col items-center justify-center gap-6 px-6 text-center"
    >
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          We hit a snag loading this page
        </h1>
        <p className="mt-2 max-w-md text-muted-foreground">
          A server error interrupted the request. Try refreshing; if the issue
          persists, sign out and back in or contact support.
        </p>
        {error.digest ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Reference: <code>{error.digest}</code>
          </p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button
          onClick={() => {
            // Re-fetch the server component tree.
            router.refresh();
            // Also reset the boundary so client state is fresh.
            reset();
          }}
        >
          Try again
        </Button>
        <Button variant="outline" onClick={() => router.push('/dashboard')}>
          Back to dashboard
        </Button>
      </div>
    </main>
  );
}
