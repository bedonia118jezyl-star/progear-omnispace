"use client";

import { useState } from "react";
import ReturnsPage from "./ReturnsPage";
import CancellationsPage from "../cancellations/CancellationsPage";

export default function ReturnsCancellationsPage({ permissions = [] }: { permissions?: string[] }) {
  const canViewReturns = permissions.includes("*") || permissions.includes("returns.view");
  const canViewCancellations = permissions.includes("*") || permissions.includes("orders.cancellations.view");
  const [tab, setTab] = useState<"returns" | "cancellations">(canViewReturns ? "returns" : "cancellations");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {canViewReturns && <button onClick={() => setTab("returns")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === "returns" ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700"}`}>Returns</button>}
        {canViewCancellations && <button onClick={() => setTab("cancellations")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === "cancellations" ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700"}`}>Order cancellations</button>}
      </div>
      {tab === "returns" ? <ReturnsPage permissions={permissions} /> : <CancellationsPage permissions={permissions} />}
    </div>
  );
}
