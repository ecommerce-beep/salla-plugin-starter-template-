"use client";

export default function DashboardError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // The error message is NOT shown: it may contain server details. The digest is in the server logs.
  return (
    <section className="card stack" role="alert">
      <h1>حدث خطأ غير متوقع</h1>
      <p className="muted">تعذر تحميل لوحة التحكم. حاول مرة أخرى بعد قليل.</p>
      <p>
        <button type="button" onClick={reset}>
          إعادة المحاولة
        </button>
      </p>
    </section>
  );
}
