type Sale = { payment_method:string; payment_status:string; fulfillment_method:string; status:string };

export function prepaid(method:string) {
  return method !== "Cash" && method !== "COD";
}

export function fulfillmentAllowed(order: Sale) {
  if (order.status === "Cancelled" || order.status === "Completed") return false;
  return order.payment_status === "Paid" ||
    (order.payment_method === "Cash" && order.fulfillment_method === "Click & Collect") ||
    (order.payment_method === "COD" && order.fulfillment_method === "Delivery");
}

export function paymentStage(order: Sale, status:string|undefined, elapsed:boolean) {
  if (status === "Failed" || status === "Expired") return status;
  if (order.status === "Cancelled") return "Cancelled";
  if (!prepaid(order.payment_method)) return "Offline";
  if (status === "Successful" && order.payment_status === "Paid" && order.status === "Confirmed") return "Confirmed";
  if (status === "Pending" && order.payment_status === "Unpaid" && order.status === "Pending")
    return elapsed ? "Deadline passed" : "Awaiting payment";
  return "Check payment status";
}
