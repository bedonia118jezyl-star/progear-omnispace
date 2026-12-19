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
        {canViewReturns && <button aria-pressed={tab === "returns"} onClick={() => setTab("returns")} className={`rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${tab === "returns" ? "bg-[#176b50] text-white" : "border border-slate-300 text-slate-700 hover:bg-slate-50"}`}>Returns</button>}
        {canViewCancellations && <button aria-pressed={tab === "cancellations"} onClick={() => setTab("cancellations")} className={`rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${tab === "cancellations" ? "bg-[#176b50] text-white" : "border border-slate-300 text-slate-700 hover:bg-slate-50"}`}>Order cancellations</button>}
      </div>
      {tab === "returns" ? <ReturnsPage permissions={permissions} /> : <CancellationsPage permissions={permissions} />}
    </div>
  );
}
