import { Skeleton } from "@/components/ui/skeleton";

export default function Loading(): React.ReactElement {
  return (
    <div className="mx-auto flex w-full max-w-[420px] flex-col gap-4 rounded-xl border border-border p-5 sm:p-6" role="status" aria-busy="true" aria-label="Carregando">
      <div className="flex items-center gap-3"><Skeleton className="size-9 rounded-lg" /><Skeleton className="h-6 w-40" /></div>
      <Skeleton className="h-4 w-64 max-w-full" />
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-32 w-full rounded-lg" />
    </div>
  );
}
