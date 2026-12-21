"use client";

import { useEffect, useState } from "react";
import { customerSupabase } from "../../lib/customer-supabase";
import styles from "./customer.module.css";

type Offer = {
  code:string; kind:string; value:number; minimum:number; cap:number|null;
  scope:string; end:string|null; limit:number|null; totalLimit:number|null;
  saving:number|null; reason:string|null;
};
const php = new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"});
const manila = new Intl.DateTimeFormat("en-PH",{timeZone:"Asia/Manila",dateStyle:"medium",timeStyle:"short"});

export function Vouchers({context,selected,busy,choose}:{
  context:string; selected?:string|null; busy:boolean; choose:(code:string)=>void;
}){
  const [response,setResponse]=useState<{key:string;offers:Offer[]|null}>();
  const offers=response?.key===context?response.offers:undefined;
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const {data,error}=await customerSupabase.rpc("pg_store_vouchers_v1",JSON.parse(context))
          .abortSignal(controller.signal);
        if(!controller.signal.aborted)setResponse({key:context,offers:!error&&Array.isArray(data)?data:null});
      }catch{
        if(!controller.signal.aborted)setResponse({key:context,offers:null});
      }
    },350);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[context]);
  return <details className={styles.vouchers}>
    <summary>Vouchers · {selected|| (offers===undefined?"Checking…":offers===null?"Unavailable":
      offers.filter(v=>!v.reason).length+" eligible")}</summary>
    <p>Choose one voucher or enter a private code below. Spend excludes delivery and tax.</p>
    {offers===null&&<p role="status">Could not check vouchers. Enter a code below to verify it.</p>}
    {offers?.length===0&&<p>No active public vouchers.</p>}
    {offers?.map(v=><div key={v.code}>
      <div><strong>{v.code} · {v.kind==="Percentage"?v.value+"%":php.format(v.value)} off</strong>
        <small>{v.scope} · Minimum {php.format(v.minimum)}{v.cap!==null?" · Up to "+php.format(v.cap):""}</small>
        {v.end&&<small>Through {manila.format(new Date(Date.parse(v.end)-1000))} Manila</small>}
        {v.limit&&<small>{v.limit} per customer</small>}
        {v.totalLimit&&<small>{v.totalLimit} total uses</small>}
        <small>{v.reason||"Save "+php.format(v.saving!)}</small>
      </div>
      <button type="button" className={styles.secondaryButton} disabled={busy||!!v.reason||v.saving==null||selected===v.code}
        onClick={()=>choose(v.code)}>{selected===v.code?"Applied":v.reason?"Unavailable":"Use"}</button>
    </div>)}
  </details>;
}
