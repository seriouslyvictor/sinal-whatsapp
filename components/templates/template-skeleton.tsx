import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder shaped like one Assunto section of Modelo cards (heading + two-column grid). */
export function TemplateGridSkeleton(): React.ReactElement {
  return (
    <div className="space-y-8" role="status" aria-busy="true" aria-label="Carregando modelos">
      <section className="space-y-3">
        <Skeleton className="h-4 w-28" />
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="flex h-full flex-col gap-3 rounded-xl border border-border p-5">
              <div className="flex items-center justify-between gap-3">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="h-3 w-2/3" />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Whole-page placeholder: header block, button and card grid. */
export function TemplatesPageSkeleton(): React.ReactElement {
  return (
    <div className="space-y-6 p-4 md:p-0">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-9 w-full rounded-md sm:w-32" />
      </div>
      <TemplateGridSkeleton />
    </div>
  );
}
