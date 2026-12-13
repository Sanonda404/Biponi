import { Skeleton } from "../ui/skeleton";

/** Shown while a lazily loaded page's code arrives. */
export function PageLoading() {
  return (
    <div role="status" aria-label="Loading… / লোড হচ্ছে…" className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6">
      <Skeleton className="h-10 w-64" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Skeleton className="h-[28rem] w-full" />
        <Skeleton className="h-[28rem] w-full" />
      </div>
    </div>
  );
}
