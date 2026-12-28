export function DashboardSkeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading monitors">
      {[0, 1].map((idx) => (
        <div key={idx} className="jar-card min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="pj-skeleton h-4 w-32" />
              <div className="pj-skeleton h-3 w-44 max-w-full" />
            </div>
            <div className="pj-skeleton h-5 w-20 shrink-0" />
          </div>
          <div className="pj-skeleton mt-4 h-3.5 w-full" />
          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3">
            <div className="pj-skeleton h-7 w-full" />
            <div className="pj-skeleton h-7 w-full" />
            <div className="pj-skeleton h-7 w-full" />
          </div>
          <div className="mt-4 flex justify-between border-t border-line pt-3">
            <div className="pj-skeleton h-4 w-20" />
            <div className="pj-skeleton h-6 w-36" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MonitorDetailSkeleton() {
  return (
    <div className="mt-4 space-y-5" aria-busy="true" aria-label="Loading monitor details">
      <div className="space-y-2">
        <div className="pj-skeleton h-7 w-48 max-w-full" />
        <div className="pj-skeleton h-3.5 w-64 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div key={idx} className="jar-card p-3.5">
            <div className="pj-skeleton h-2.5 w-16" />
            <div className="pj-skeleton mt-2 h-5 w-20" />
          </div>
        ))}
      </div>
      <div className="jar-card p-5">
        <div className="pj-skeleton h-4 w-36" />
        <div className="pj-skeleton mt-4 h-8 w-full" />
      </div>
      <div className="jar-card p-5">
        <div className="pj-skeleton h-4 w-44" />
        <div className="pj-skeleton mt-4 h-40 w-full" />
      </div>
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div className="mt-6 space-y-5" aria-busy="true" aria-label="Loading settings">
      {[0, 1].map((idx) => (
        <div key={idx} className="jar-card space-y-4 p-5 sm:p-6">
          <div className="pj-skeleton h-5 w-40" />
          <div className="pj-skeleton h-3.5 w-72 max-w-full" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="pj-skeleton h-9 w-full" />
            <div className="pj-skeleton h-9 w-full" />
          </div>
          <div className="pj-skeleton h-9 w-36" />
        </div>
      ))}
    </div>
  );
}

export function PublicStatusSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-16 pt-10 sm:px-6" aria-busy="true" aria-label="Loading status page">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="pj-skeleton h-8 w-8 shrink-0" />
          <div className="space-y-2">
            <div className="pj-skeleton h-6 w-48 max-w-full" />
            <div className="pj-skeleton h-3.5 w-64 max-w-full" />
          </div>
        </div>
        <div className="pj-skeleton h-8 w-20 shrink-0" />
      </div>
      <div className="pj-skeleton h-14 w-full" />
      {[0, 1].map((idx) => (
        <div key={idx} className="jar-card space-y-3 p-4 sm:p-5">
          <div className="flex justify-between gap-3">
            <div className="pj-skeleton h-4 w-36" />
            <div className="pj-skeleton h-5 w-20" />
          </div>
          <div className="pj-skeleton h-8 w-full" />
          <div className="pj-skeleton h-3.5 w-48 max-w-full" />
        </div>
      ))}
    </div>
  );
}
