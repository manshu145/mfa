import { Skeleton } from '@/components/ui/skeleton';

/**
 * Top-level loading.tsx. Rendered while a route segment higher in the tree
 * is suspending (e.g. during the very first navigation into the app shell).
 * Kept generic and centred so it works for both marketing and app routes.
 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6"
    >
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="h-4 w-56" />
      <span className="sr-only">Loading...</span>
    </div>
  );
}
