import { Skeleton } from "@/components/ui/skeleton";

export default function Loading(): React.ReactElement {
  return (
    <div className="space-y-6 p-4 md:p-0" role="status" aria-busy="true" aria-label="Carregando">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="flex h-[min(640px,70dvh)] flex-col gap-2 rounded-lg border border-border p-3">
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="h-9 w-full" />
        {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
      </div>
    </div>
  );
}
