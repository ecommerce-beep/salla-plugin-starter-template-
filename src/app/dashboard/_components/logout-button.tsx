"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function LogoutButton({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRF-Token": csrfToken } }).catch(() => undefined);
    router.refresh(); // re-render the dashboard without the (now revoked) session
    setBusy(false);
  }
  return (
    <button type="button" className="secondary" onClick={logout} disabled={busy}>
      تسجيل الخروج
    </button>
  );
}
