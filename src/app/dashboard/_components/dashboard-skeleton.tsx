export function DashboardSkeleton() {
  return (
    <section className="card stack" aria-busy="true" aria-live="polite">
      <span className="visually-hidden">جارِ التحميل…</span>
      <div className="skeleton" style={{ inlineSize: "40%" }} />
      <div className="skeleton" />
      <div className="skeleton" style={{ inlineSize: "70%" }} />
    </section>
  );
}
