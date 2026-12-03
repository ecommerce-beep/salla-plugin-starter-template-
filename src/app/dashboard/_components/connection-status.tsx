import type { ConnectionStatusDto } from "@/modules/merchants/merchant-status";

const STATE_LABEL: Record<ConnectionStatusDto["connection"]["state"], { text: string; tone: "success" | "warning" | "danger" }> = {
  connected: { text: "متصل", tone: "success" },
  token_expired: { text: "انتهت صلاحية التوكن (سيتم التجديد تلقائيًا)", tone: "warning" },
  reauthorization_required: { text: "يلزم إعادة تفويض التطبيق", tone: "danger" },
  not_authorized: { text: "غير مفوَّض", tone: "danger" },
};

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ar-SA", { dateStyle: "medium", timeStyle: "short" }) : "—");

export function ConnectionStatusCard({ status }: { status: ConnectionStatusDto }) {
  const label = STATE_LABEL[status.connection.state];
  return (
    <section className="card stack" aria-labelledby="conn-title">
      <h2 id="conn-title">حالة الاتصال بسلة</h2>
      <p>
        <span className={`badge ${label.tone}`}>{label.text}</span>
      </p>
      <dl className="kv">
        <dt>رقم المتجر</dt>
        <dd dir="ltr">{status.merchant.sallaMerchantId}</dd>
        <dt>تاريخ التثبيت</dt>
        <dd>{fmt(status.merchant.installedAt)}</dd>
        <dt>صلاحية التوكن حتى</dt>
        <dd>{fmt(status.connection.accessTokenExpiresAt)}</dd>
        <dt>آخر تجديد</dt>
        <dd>{fmt(status.connection.lastRefreshedAt)}</dd>
        <dt>الصلاحيات (Scopes)</dt>
        <dd dir="ltr">{status.connection.scopes.length ? status.connection.scopes.join(", ") : "—"}</dd>
      </dl>
      {status.connection.state === "reauthorization_required" && (
        <p className="alert error" role="status">
          يرجى إعادة تثبيت/تحديث التطبيق من متجر تطبيقات سلة لاستعادة الاتصال.
        </p>
      )}
    </section>
  );
}
