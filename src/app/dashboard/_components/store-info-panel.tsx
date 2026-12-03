"use client";

import { useState } from "react";

interface StoreInfo {
  id: string | number | null;
  name: string | null;
  domain: string | null;
  plan: string | null;
  currency: string | null;
}

type State = { kind: "idle" } | { kind: "loading" } | { kind: "loaded"; data: StoreInfo } | { kind: "error"; message: string };

/** Example of calling the Salla API through our own server route (the browser never sees a token). */
export function StoreInfoPanel() {
  const [state, setState] = useState<State>({ kind: "idle" });

  async function load() {
    setState({ kind: "loading" });
    try {
      const res = await fetch("/api/dashboard/store-info", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          res.status === 409
            ? "يلزم إعادة تفويض التطبيق."
            : res.status === 429
              ? "تم تجاوز حد الطلبات لدى سلة، حاول بعد قليل."
              : res.status === 503
                ? "بيانات اعتماد سلة غير مُعدّة على الخادم."
                : "تعذر جلب بيانات المتجر من سلة.";
        setState({ kind: "error", message });
        return;
      }
      setState({ kind: "loaded", data: body.data });
    } catch {
      setState({ kind: "error", message: "تعذر الاتصال بالخادم." });
    }
  }

  return (
    <section className="card stack" aria-labelledby="store-title" aria-busy={state.kind === "loading"}>
      <h2 id="store-title">بيانات المتجر (مثال Salla API)</h2>
      {state.kind === "idle" && <p className="muted">اضغط الزر لتجربة طلب حقيقي إلى Salla API.</p>}
      {state.kind === "loading" && <div className="skeleton" />}
      {state.kind === "error" && (
        <p className="alert error" role="alert">
          {state.message}
        </p>
      )}
      {state.kind === "loaded" && (
        <dl className="kv">
          <dt>الاسم</dt>
          <dd>{state.data.name ?? "—"}</dd>
          <dt>النطاق</dt>
          <dd dir="ltr">{state.data.domain ?? "—"}</dd>
          <dt>العملة</dt>
          <dd>{state.data.currency ?? "—"}</dd>
        </dl>
      )}
      <p>
        <button type="button" className="secondary" onClick={load} disabled={state.kind === "loading"}>
          جلب بيانات المتجر
        </button>
      </p>
    </section>
  );
}
