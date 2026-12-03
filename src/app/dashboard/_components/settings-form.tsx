"use client";

import { useState, type FormEvent } from "react";
import type { SettingsDto } from "@/modules/settings/settings.service";
import type { MerchantSettingsValues } from "@/modules/settings/settings.schema";

type State = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

export function SettingsForm({ initial, csrfToken }: { initial: SettingsDto; csrfToken: string }) {
  const [values, setValues] = useState<MerchantSettingsValues>(initial.values);
  const [version, setVersion] = useState(initial.version);
  const [state, setState] = useState<State>({ kind: "idle" });

  const set = <K extends keyof MerchantSettingsValues>(key: K, value: MerchantSettingsValues[K]) => setValues((v) => ({ ...v, [key]: value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setState({ kind: "saving" });
    try {
      const res = await fetch("/api/dashboard/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ version, values }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          res.status === 409 ? "تم تعديل الإعدادات من مكان آخر. أعد تحميل الصفحة." : res.status === 422 ? "بعض الحقول غير صحيحة." : "تعذر الحفظ. حاول مرة أخرى.";
        setState({ kind: "error", message });
        return;
      }
      setValues(body.data.values);
      setVersion(body.data.version);
      setState({ kind: "saved" });
    } catch {
      setState({ kind: "error", message: "تعذر الاتصال بالخادم." });
    }
  }

  return (
    <form className="card stack" onSubmit={onSubmit} aria-labelledby="settings-title" noValidate>
      <h2 id="settings-title">إعدادات التطبيق</h2>

      <label className="checkbox">
        <input type="checkbox" checked={values.enabled} onChange={(e) => set("enabled", e.target.checked)} />
        تفعيل التطبيق لهذا المتجر
      </label>

      <label htmlFor="displayName">
        الاسم الظاهر
        <input id="displayName" type="text" maxLength={80} value={values.displayName} onChange={(e) => set("displayName", e.target.value)} />
      </label>

      <label htmlFor="notificationEmail">
        بريد الإشعارات
        <input
          id="notificationEmail"
          type="email"
          dir="ltr"
          maxLength={254}
          value={values.notificationEmail}
          onChange={(e) => set("notificationEmail", e.target.value)}
        />
      </label>

      <label htmlFor="language">
        اللغة
        <select id="language" value={values.language} onChange={(e) => set("language", e.target.value as MerchantSettingsValues["language"])}>
          <option value="ar">العربية</option>
          <option value="en">English</option>
        </select>
      </label>

      <div aria-live="polite">
        {state.kind === "saved" && <p className="alert success">تم الحفظ.</p>}
        {state.kind === "error" && (
          <p className="alert error" role="alert">
            {state.message}
          </p>
        )}
      </div>

      <p>
        <button type="submit" disabled={state.kind === "saving"}>
          {state.kind === "saving" ? "جارِ الحفظ…" : "حفظ"}
        </button>
      </p>
    </form>
  );
}
