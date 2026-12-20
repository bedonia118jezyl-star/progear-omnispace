/** Customer bag persistence and quantity helpers. No order creation or API side effects. */
export type PurchaseVariant = { id:number; price:number; available?:boolean; available_quantity?:number; stock_quantity?:number };
export type PurchaseLine<P,V extends PurchaseVariant> = { variant_id:number; product:P; variant:V; quantity:number };
export const bagKey = (owner:string) => `progear-customer-bag-v2:${owner}`;
export const pendingKey = (owner:string) => `progear-customer-checkout-pending-v2:${owner}`;
export function validQuantity(quantity:number) {
  return Number.isSafeInteger(quantity)&&quantity>0;
}
export function availableQuantity(variant:PurchaseVariant) {
  if(!variant.available)return 0;
  // The staging API returns the maximum net stock at one eligible location.
  // Do not mistake total on-hand stock for actually available stock.
  return Number.isSafeInteger(variant.available_quantity)&&Number(variant.available_quantity)>=0 ? Number(variant.available_quantity) : null;
}
export function quantityIssue(variant:PurchaseVariant,quantity:number) {
  if(!validQuantity(quantity))return "Enter a positive whole-number quantity.";
  const available=availableQuantity(variant);
  if(available===null)return "Current stock quantity could not be verified. Please try again.";
  if(quantity>available)return available===0?"This variant is out of stock.":`Only ${available} available for one order right now.`;
  if(variant.price==null||String(variant.price).trim()===""||!Number.isFinite(Number(variant.price))||Number(variant.price)<0)return "Current price could not be verified.";
  return "";
}
export function mergeLines<P,V extends PurchaseVariant>(base:PurchaseLine<P,V>[],added:PurchaseLine<P,V>[]) {
  const map=new Map(base.map(line=>[line.variant_id,line]));
  for(const line of added){
    const previous=map.get(line.variant_id);
    map.set(line.variant_id,{...line,quantity:(previous?.quantity??0)+line.quantity});
  }
  return [...map.values()];
}
export function merchandiseSubtotal<P,V extends PurchaseVariant>(lines:PurchaseLine<P,V>[]) {
  return lines.reduce((sum,line)=>sum+Math.round(Number(line.variant.price)*100)*line.quantity,0)/100;
}
export function removePurchased<P,V extends PurchaseVariant>(bag:PurchaseLine<P,V>[],purchased:PurchaseLine<P,V>[]) {
  const quantities=new Map(purchased.map(line=>[line.variant_id,line.quantity]));
  return bag.flatMap(line=>{
    const quantity=line.quantity-(quantities.get(line.variant_id)??0);
    return quantity>0?[{...line,quantity}]:[];
  });
}

export type PurchasedQuantity = {variant_id:number;quantity:number};
export type BagEnvelope<P,V extends PurchaseVariant> = {lines:PurchaseLine<P,V>[];applied:string[]};
export function applyConfirmedPurchase<P,V extends PurchaseVariant>(bag:BagEnvelope<P,V>,items:PurchasedQuantity[],attempt:string,mode:"bag"|"buy-now"):BagEnvelope<P,V>{
  if(bag.applied.includes(attempt))return bag;
  const quantities=new Map(items.map(i=>[i.variant_id,i.quantity]));
  return {lines:mode==="buy-now"?bag.lines:bag.lines.flatMap(line=>{
    const quantity=line.quantity-(quantities.get(line.variant_id)||0);
    return quantity>0?[{...line,quantity}]:[];
  }),applied:[...bag.applied,attempt].slice(-200)};
}
