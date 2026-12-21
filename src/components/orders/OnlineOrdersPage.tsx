
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { fulfillmentAllowed } from "../../lib/checkout-payment";
import { supabase } from "../../lib/supabase";
import ManagerDialog from "../ui/ManagerDialog";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

import ProductArtwork from "../ProductArtwork";
type Fulfillment = {
  events?:{new_status:string|null;created_at:string}[];
  id: number;
  sale_id: number;
  location_id: number;
  fulfillment_method: string;
  status: string;
  tracking_number?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
};

type OnlineOrder = {
  items?:{quantity:number;variant?:{sku:string;size:string;color:string;product?:{id:number;name:string;slug:string;image_url:string}}}[];
  id: number;
  order_number: string;
  customer_id: number;
  status: string;
  payment_status: string;
  payment_method: string;
  subtotal: number;
  discount: number;
  delivery_fee: number;
  tax_amount: number;
  total_amount: number;
  fulfillment_method: string;
  shipping_address: string | null;
  created_at: string;
  fulfillment: Fulfillment | null;
};

type Props = {
  permissions?: string[];
};

type FulfillmentAction = "accept" | "prepare" | "complete";

type FulfillmentButton = readonly [FulfillmentAction, string];

function fulfillmentActionsForStatus(status?: string): FulfillmentButton[] {
  switch (status?.trim().toLowerCase()) {
    case "pending store acceptance":
      return [["accept", "Accept"]];
    case "ready to pick & pack":
      return [["prepare", "Prepare"]];
    case "ready for pickup":
    case "shipped":
      return [["complete", "Complete"]];
    default:
      return [];
  }
}
const money = (value: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(Number(value || 0));

const dateTime = (value: string) =>
  new Date(value).toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  });

const statusStyle = (status: string) => {
  const normalized = status.toLowerCase();

  if (normalized.includes("complete") || normalized.includes("delivered")) {
    return "bg-green-100 text-green-700";
  }

  if (normalized.includes("cancel")) {
    return "bg-red-100 text-red-700";
  }

  if (normalized.includes("pending")) {
    return "bg-amber-100 text-amber-700";
  }

  if (normalized.includes("ready")) {
    return "bg-blue-100 text-blue-700";
  }

  return "bg-gray-100 text-gray-700";
};

export default function OnlineOrdersPage({
  permissions = [],
}: Props) {
  const canView = permissions.includes("*") || permissions.includes("orders.fulfillment.view");
  const canUpdate = permissions.includes("*") || permissions.includes("orders.fulfillment.update");

  const [orders, setOrders] = useState<OnlineOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");

  const [selectedOrder, setSelectedOrder] = useState<OnlineOrder | null>(null);
  const [selectedAction, setSelectedAction] =
    useState<FulfillmentAction | null>(null);
  const [trackingNumber, setTrackingNumber] = useState("");
  const [actionNotes, setActionNotes] = useState("");

  const getHeaders = useCallback(async () => {
    if (!API_URL) {
      throw new Error("API URL is not configured.");
    }

    const { data, error } = await supabase.auth.getSession();

    if (error) throw error;

    const token = data.session?.access_token;

    if (!token) {
      throw new Error("Authentication required.");
    }

    return {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
  }, []);

  const request = useCallback(
    async (path: string, options: RequestInit = {}) => {
      const headers = await getHeaders();

      const response = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: {
          ...headers,
          ...options.headers,
        },
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.detail || result?.message || "The request failed."
        );
      }

      return result;
    },
    [getHeaders]
  );

  const [offset,setOffset]=useState(0);
  const [total,setTotal]=useState(0);
  const loadOrders = useCallback(async (isRefresh = false) => {
    await Promise.resolve();
    if (!canView) {
      setOrders([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setError("");

      const result = await request("/orders/staff/queue?offset="+offset);
      setTotal(result?.total_count??0);

      setOrders(Array.isArray(result?.orders) ? result.orders : []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to retrieve online orders."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [request, canView, offset]);

  useEffect(() => {
    const task = window.setTimeout(() => void loadOrders(), 0);
    return () => window.clearTimeout(task);
  }, [canView, loadOrders]);

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      const fulfillmentStatus = order.fulfillment?.status || "No fulfillment";

      const matchesSearch = [
        order.order_number,
        String(order.id),
        String(order.customer_id),
        order.payment_method,
        order.fulfillment_method,
        fulfillmentStatus,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase());

      const matchesStatus =
        statusFilter === "all" ||
        fulfillmentStatus === statusFilter;

      const matchesPayment =
        paymentFilter === "all" ||
        order.payment_status === paymentFilter;

      return matchesSearch && matchesStatus && matchesPayment;
    });
  }, [orders, search, statusFilter, paymentFilter]);

  const fulfillmentStatuses = useMemo(
    () =>
      Array.from(
        new Set(
          orders
            .map((order) => order.fulfillment?.status)
            .filter((status): status is string => Boolean(status))
        )
      ).sort(),
    [orders]
  );

  const totalOrders = orders.length;

  const pendingOrders = orders.filter((order) =>
    order.fulfillment?.status?.toLowerCase().includes("pending")
  ).length;

  const activeOrders = orders.filter((order) => {
    const status = order.fulfillment?.status?.toLowerCase() || "";
    return (
      Boolean(status) &&
      !status.includes("complete") &&
      !status.includes("cancel")
    );
  }).length;

  const completedOrders = orders.filter((order) =>
    order.fulfillment?.status?.toLowerCase().includes("complete")
  ).length;

  const paidOrders = orders.filter(
    (order) => order.payment_status === "Paid"
  ).length;

  function openAction(
    order: OnlineOrder,
    action: FulfillmentAction
  ) {
    setSelectedOrder(order);
    setSelectedAction(action);
    setTrackingNumber(order.fulfillment?.tracking_number || "");
    setActionNotes("");
  }

  function closeAction() {
    setSelectedOrder(null);
    setSelectedAction(null);
    setTrackingNumber("");
    setActionNotes("");
  }

  async function updateFulfillment(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!selectedOrder?.fulfillment || !selectedAction || !fulfillmentAllowed(selectedOrder)) {
      setError("No fulfillment record is selected.");
      return;
    }

    try {
      setBusy(true);
      setError("");
      setNotice("");

      await request(
        `/orders/fulfillments/${selectedOrder.fulfillment.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            action: selectedAction,
            tracking_number: trackingNumber.trim() || null,
            notes: actionNotes.trim() || null,
          }),
        }
      );

      const actionLabels: Record<FulfillmentAction, string> = {
        accept: "Order accepted",
        prepare: "Order preparation updated",
        complete: "Order fulfillment completed",
      };

      setNotice(actionLabels[selectedAction] + " successfully.");
      closeAction();
      await loadOrders(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update order fulfillment."
      );
    } finally {
      setBusy(false);
    }
  }

  if (!canView) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold">Online Orders & Fulfillment</h1>
        <p className="mt-2 text-sm text-gray-500">
          You do not have permission to view the staff order queue.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
            ProGear Management
          </p>
          <h1 className="mt-1 text-2xl font-bold">
            Online Orders & Fulfillment
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Monitor online orders and process their fulfillment.
          </p>
        </div>

        <button
          onClick={() => loadOrders(true)}
          disabled={refreshing}
          className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "Refresh Orders"}
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg bg-green-50 p-4 text-sm text-green-700">
          {notice}
          <button
            onClick={() => setNotice("")}
            className="ml-3 font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: "Orders on this page", value: totalOrders },
          { label: "Pending Orders", value: pendingOrders },
          { label: "Active Fulfillments", value: activeOrders },
          { label: "Completed Fulfillments", value: completedOrders },
          { label: "Paid Orders", value: paidOrders },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border bg-white p-5"
          >
            <p className="text-sm text-gray-500">{item.label}</p>
            <p className="mt-2 text-2xl font-bold">
              {loading ? "—" : item.value.toLocaleString("en-PH")}
            </p>
          </div>
        ))}
      </div>

      <section className="rounded-xl border bg-white p-5">
        <div className="mb-5">
          <h2 className="text-lg font-semibold">Order Queue</h2>
            <div className="ops-strip"><button disabled={!offset||loading} onClick={()=>setOffset(offset-50)}>Previous</button>{total.toLocaleString("en-PH")} orders · metrics and filters apply to page {1+offset/50}<button disabled={offset+50>=total||loading} onClick={()=>setOffset(offset+50)}>Next</button></div>
          <p className="text-sm text-gray-500">
            The latest online orders and their fulfillment status.
          </p>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-3">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search order number or customer ID..."
            className="rounded-lg border px-3 py-2 text-sm"
          />

          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="rounded-lg border px-3 py-2 text-sm"
          >
            <option value="all">All Fulfillment Statuses</option>
            {fulfillmentStatuses.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>

          <select
            value={paymentFilter}
            onChange={(event) => setPaymentFilter(event.target.value)}
            className="rounded-lg border px-3 py-2 text-sm"
          >
            <option value="all">All Payment Statuses</option>
            {Array.from(
              new Set(orders.map((order) => order.payment_status))
            )
              .filter(Boolean)
              .map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
          </select>
        </div>

        {loading ? (
          <p className="py-10 text-center text-sm text-gray-500">
            Loading online orders...
          </p>
        ) : filteredOrders.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500">
            No online orders match your filters.
          </p>
        ) : (
          <div className="space-y-4">
            {filteredOrders.map((order) => {
              const fulfillment = order.fulfillment;
              const availableActions = fulfillmentAllowed(order) ? fulfillmentActionsForStatus(fulfillment?.status) : [];

              return (
                <article
                  key={order.id}
                  className="rounded-xl border p-4 transition hover:border-gray-300"
                >
                  {order.items?.length?<details className="ops-events"><summary>{order.items.reduce((n,i)=>n+i.quantity,0)} units · Products and fulfillment history</summary>
                    {order.items.map((i,index)=><div key={index}><ProductArtwork className="ops-thumb" product={i.variant?.product}/>{i.variant?.product?.name} × {i.quantity}<small className="block">{[i.variant?.sku,i.variant?.size,i.variant?.color].filter(Boolean).join(" / ")}</small></div>)}
                    {fulfillment?.events?.slice().sort((a,b)=>a.created_at.localeCompare(b.created_at)).map((event,index)=><p key={index}>{dateTime(event.created_at)} · {event.new_status||"Fulfillment updated"}</p>)}</details>:null}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-gray-500">
                        ORDER NUMBER
                      </p>
                      <h3 className="mt-1 text-lg font-bold">
                        {order.order_number || `Order #${order.id}`}
                      </h3>
                      <p className="mt-1 text-xs text-gray-500">
                        Customer ID: {order.customer_id} ·{" "}
                        {dateTime(order.created_at)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${statusStyle(
                          order.payment_status
                        )}`}
                      >
                        Payment: {order.payment_status}
                      </span>

                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${statusStyle(
                          fulfillment?.status || "No fulfillment"
                        )}`}
                      >
                        {fulfillment?.status || "No fulfillment"}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="text-xs text-gray-500">Order Total</p>
                      <p className="mt-1 font-semibold">
                        {money(order.total_amount)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-gray-500">Payment Method</p>
                      <p className="mt-1 font-medium">
                        {order.payment_method || "—"}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-gray-500">Fulfillment Method</p>
                      <p className="mt-1 font-medium">
                        {order.fulfillment_method || "—"}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-gray-500">Assigned Location ID</p>
                      <p className="mt-1 font-medium">
                        {fulfillment?.location_id ?? "Not assigned"}
                      </p>
                    </div>
                  </div>

                  {order.shipping_address && (
                    <div className="mt-4 rounded-lg bg-gray-50 p-3">
                      <p className="text-xs font-semibold text-gray-500">
                        SHIPPING ADDRESS
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm">
                        {order.shipping_address}
                      </p>
                    </div>
                  )}

                  {fulfillment?.tracking_number && (
                    <p className="mt-3 text-sm text-gray-600">
                      Tracking Number:{" "}
                      <span className="font-semibold">
                        {fulfillment.tracking_number}
                      </span>
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                    <p className="text-xs text-gray-500">
                      Fulfillment ID: {fulfillment?.id ?? "Unavailable"}
                    </p>

                    {fulfillment && !fulfillmentAllowed(order) && order.status==="Pending" && <span>Payment required before fulfillment</span>}
                    {canUpdate && fulfillment && availableActions.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {availableActions.map(([action, label]) => (
                          <button
                            key={action}
                            onClick={() => openAction(order, action)}
                            className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                              action === "complete"
                                ? "bg-green-600 text-white hover:bg-green-700"
                                : action === "accept"
                                  ? "bg-[#176b50] text-white hover:bg-[#104c3b]"
                                  : "border hover:bg-gray-50"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {selectedOrder && selectedAction && (
        <ManagerDialog
          title={selectedAction === "accept" ? "Accept Order" : selectedAction === "prepare" ? "Prepare Order" : "Complete Fulfillment"}
          onClose={closeAction}
          widthClass="max-w-lg"
        >
          <form
            onSubmit={updateFulfillment}
            className="space-y-5"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="mt-1 text-sm text-gray-500">
                  {selectedOrder.order_number}
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-gray-50 p-3 text-sm">
              <p>
                <span className="text-gray-500">Current status:</span>{" "}
                <strong>
                  {selectedOrder.fulfillment?.status || "Unknown"}
                </strong>
              </p>
              <p className="mt-1">
                <span className="text-gray-500">Order total:</span>{" "}
                <strong>{money(selectedOrder.total_amount)}</strong>
              </p>
            </div>

            <label className="block space-y-1">
              <span className="text-sm font-medium">
                Tracking Number (optional)
              </span>
              <input
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
                placeholder="Enter tracking number"
                className="w-full rounded-lg border px-3 py-2 text-sm"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-sm font-medium">Notes (optional)</span>
              <textarea
                rows={3}
                value={actionNotes}
                onChange={(event) => setActionNotes(event.target.value)}
                placeholder="Add fulfillment notes..."
                className="w-full rounded-lg border px-3 py-2 text-sm"
              />
            </label>

            <div className="flex justify-end gap-2 border-t pt-4">
              <button
                type="button"
                onClick={closeAction}
                className="rounded-lg border px-4 py-2 text-sm"
              >
                Cancel
              </button>

              <button
                disabled={busy}
                className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50"
              >
                {busy ? "Updating..." : "Confirm Update"}
              </button>
            </div>
          </form>
        </ManagerDialog>
      )}
    </div>
  );
}
