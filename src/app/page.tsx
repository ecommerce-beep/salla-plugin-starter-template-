import Link from "next/link";

export default function Home() {
  return (
    <main className="container stack">
      <h1>تطبيق سلة</h1>
      <p className="muted">هذا التطبيق مبني على قالب salla-app-starter.</p>
      <p>
        <Link className="button" href="/dashboard">
          فتح لوحة التحكم
        </Link>
      </p>
    </main>
  );
}
