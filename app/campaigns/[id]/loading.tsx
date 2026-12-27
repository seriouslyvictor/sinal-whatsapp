import { Skeleton } from "@/components/ui/skeleton";
import { TrackingSkeleton } from "@/components/envio/tracking";

export default function Loading(): React.ReactElement {
  return (
    <div className="flex flex-col gap-6 p-4 md:p-0">
      <Skeleton className="h-9 w-40" />
      <div className="flex flex-col gap-2"><Skeleton className="h-8 w-64" /><Skeleton className="h-4 w-72" /></div>
      <TrackingSkeleton />
    </div>
  );
}
