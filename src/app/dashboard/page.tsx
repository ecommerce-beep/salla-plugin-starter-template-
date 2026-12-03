import { Suspense } from "react";
import { getContainer } from "@/server/container";
import { getPageSession } from "@/modules/auth/page-session";
import { getConnectionStatus } from "@/modules/merchants/merchant-status";
import { ConnectionStatusCard } from "./_components/connection-status";
import { SettingsForm } from "./_components/settings-form";
import { StoreInfoPanel } from "./_components/store-info-panel";
import { LogoutButton } from "./_components/logout-button";
import { DashboardSkeleton } from "./_components/dashboard-skeleton";

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardContent />
    </Suspense>
  );
}

async function DashboardContent() {
  const session = await getPageSession();

  if (!session) {
    // Fail closed: no verified session => no merchant data, no hints about which stores exist.
    return (
      <section className="card stack" aria-labelledby="signin-title">
        <h1 id="signin-title">يلزم تسجيل الدخول</h1>
        <p>افتح لوحة التحكم من داخل لوحة تاجر سلة، أو استخدم رابط دخول صالح.</p>
        <p className="muted">
          ملاحظة للمطوّر: تسجيل الدخول من داخل سلة (Embedded) غير مُفعّل بعد في هذا القالب. للتطوير المحلي استخدم <code>npm run dev:login-link</code>.
        </p>
      </section>
    );
  }

  const c = getContainer();
  const [status, settings] = await Promise.all([getConnectionStatus(c, session.merchantId), c.settings.get(session.merchantId)]);
  const csrfToken = c.sessions.csrfTokenFor(session.sessionId);

  return (
    <>
      <div className="app-toolbar" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem" }}>
        <h1>مرحبًا 👋</h1>
        <LogoutButton csrfToken={csrfToken} />
      </div>
      <div className="grid">
        {status ? (
          <ConnectionStatusCard status={status} />
        ) : (
          <section className="card">
            <p>لا توجد بيانات تثبيت لهذا المتجر بعد.</p>
          </section>
        )}
        <StoreInfoPanel />
      </div>
      <SettingsForm initial={settings} csrfToken={csrfToken} />
    </>
  );
}
