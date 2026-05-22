import { Skeleton } from '@/components/ui/skeleton';

export default function MeetingsLoading() {
  return (
    <div role="status" aria-label="Loading meetings" className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-32" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
      <span className="sr-only">Loading meetings...</span>
    </div>
  );
}
