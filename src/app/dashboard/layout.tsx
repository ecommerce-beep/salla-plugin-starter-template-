export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <>
      <header className="app-header">
        <div className="container">
          <strong>لوحة تحكم التطبيق</strong>
          <span className="muted">Salla App</span>
        </div>
      </header>
      <main className="container stack" id="main">
        {children}
      </main>
    </>
  );
}
