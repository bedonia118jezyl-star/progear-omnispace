"use client";
import { flushSync } from "react-dom";
import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import ProductArtwork from "../ProductArtwork";
import "./analytics.css";

const sections = {
 Sales:"Sales Performance", Finance:"Financial Performance", Products:"Products & Departments",
 Inventory:"Inventory Analytics", Purchasing:"Purchasing & Suppliers", Returns:"Returns & Refunds",
 Customers:"Customer Analytics", Reviews:"Reviews & Satisfaction"
};
type Section=keyof typeof sections;
const gates:Record<Section,string>={Sales:"sales",Finance:"profit_loss",Products:"sales",Inventory:"inventory",Purchasing:"purchases",Returns:"sales",Customers:"customers",Reviews:"reviews"};
type Row={label:string;[key:string]:string|number|null};
type Report={start:string;finish:string;tables:Record<string,Row[]|null>};
type Props={permissions:string[];onNavigate?:(page:string)=>void};
const dates=["Today","Last 7 days","Last 30 days","This month","Last month","This quarter","This year","Last year","All available history","Custom"];
const iso=(d:Date)=>d.toISOString().slice(0,10);
const shift=(d:string,n:number)=>iso(new Date(Date.parse(d)+n*86400000));
function range(preset:string,today:string):[string,string]{
 const [y,m]=today.split("-").map(Number),month=today.slice(0,7)+"-01";
 switch(preset){
 case "Today":return [today,today];
 case "Last 7 days":return [shift(today,-6),today];
 case "This month":return [month,today];
 case "Last month":return [shift(month,-1).slice(0,7)+"-01",shift(month,-1)];
 case "This quarter":return [iso(new Date(Date.UTC(y,3*Math.floor((m-1)/3),1))),today];
 case "This year":return [y+"-01-01",today];
 case "Last year":return [(y-1)+"-01-01",(y-1)+"-12-31"];
 case "All available history":return ["",today];
 default:return [shift(today,-29),today];
 }
}
function compare(a:string,b:string,method:string){
 if(!a||method==="None")return null;
 const previous=(s:string)=>String(+s.slice(0,4)-1)+(s.endsWith("02-29")?"-02-28":s.slice(4));
 return method==="Year over year"?[previous(a),previous(b)]:[shift(a,-1-(Date.parse(b)-Date.parse(a))/86400000),shift(a,-1)];
}
const dimensions:Record<Section,string[]>={Sales:["Channel","Status"],Finance:["Channel","Status"],Products:["Department","Product","Brand","Activity"],Inventory:["Location"],Purchasing:["Supplier","Status"],Returns:["Status"],Customers:["Channel"],Reviews:["Department"]};
const dimensionKey:Record<string,string>={Channel:"Channels",Status:"Status",Department:"Departments",Product:"Products",Brand:"Brands",Activity:"Activities",Location:"Locations",Supplier:"Suppliers"};
const notes:Record<Section,string>={
 Sales:"Paid or refunded orders excluding cancellations, by Manila order date. Completed is a subset. AOV uses net sales per recognized order. Return rate counts orders with completed returns divided by recognized orders.",
 Finance:"Gross less discounts and completed returned merchandise gives net sales. Gross profit uses discounted merchandise less allocated FIFO cost. Adjusted profit uses net sales less net FIFO cost. Tax and delivery stay separate. Collections and order refunds follow the order cohort. Processed refunds follow the refund date.",
 Products:"Historical lines include inactive items. Net units exclude completed returns. Activity groups overlap and must never be summed. Slow sellers are sold products with the fewest net units in this period. The unfiltered zero-sales list compares current active products with recognized sale lines.",
 Inventory:"Current variant-location balances. Available equals on hand less reserved. Low means 1–5 available, out means zero or less. FIFO value requires matching quantities. Only movements use the date filter. Turnover and days outstanding are unavailable without reliable historical average value.",
 Purchasing:"Orders by purchase date, including drafts unless filtered. Receipt cost uses actual received quantities and receipt prices through today. Lead days run to first receipt. Promised delivery dates are unavailable.",
 Returns:"Requests by return date. Returned units count completed returns only. Restored units require recorded FIFO restoration. Refunds count successful return refunds by processing date. See Sales for the cohort return rate.",
 Customers:"Identified buyers only. New buyers have no earlier recognized purchase across any channel. Repeat rate is the share with multiple orders in the period. Frequency is orders per buyer. Channel buyers can overlap.",
 Reviews:"Submission dates, current moderation status. Only approved ratings enter averages and star counts. No rating is inferred from missing reviews. Staging ratings include labeled synthetic historical feedback linked to recorded purchases, not genuine endorsements."
};
const money=new Set("gross discounts before_returns returns_value net_sales aov tax delivery collections order_refunds cogs gross_profit restored net_cogs adjusted_profit refunds valuation order_value receipt_cost".split(" "));
const pct=new Set(["margin","repeat_rate","return_rate","share"]);
const names:Record<string,string>={net_sales:"Net merchandise sales",gross:"Gross merchandise",aov:"Average order value",cogs:"FIFO COGS",net_cogs:"Net COGS",adjusted_profit:"Adjusted gross profit",gross_profit:"Gross profit before returns",margin:"Adjusted margin",restored:"FIFO cost restored",valuation:"Current FIFO value",orders:"Recognized orders",completed:"Completed orders",units:"Units",returned:"Returned units",low_stock:"Low stock",aged_units:"Units aged 90+ days",rating:"Approved rating",share:"Contribution",returns_value:"Returned merchandise",collections:"Successful collections",order_refunds:"Order refunds",lead_days:"Days to first receipt"};
const title=(k:string)=>names[k]||k.replaceAll("_"," ").replace(/^./,x=>x.toUpperCase());
const visible=(k:string)=>!["id","image_url","slug"].includes(k);
function fmt(k:string,v:Row[string]|undefined){
 if(v==null)return "Unavailable";
 if(typeof v!=="number")return v;
 return (money.has(k)?"₱":"")+v.toLocaleString("en-PH",{minimumFractionDigits:money.has(k)?2:0,maximumFractionDigits:2})+(pct.has(k)?"%":"");
}
const main:Record<Section,string[]>={Sales:["net_sales","completed","units","aov","return_rate","orders"],Finance:["gross","discounts","net_sales","net_cogs","adjusted_profit","margin"],Inventory:["on_hand","reserved","available","valuation","low_stock","out_of_stock"],Purchasing:["purchase_orders","receipt_cost","ordered","received","outstanding","partial"],Products:["net_sales","units","net_units","adjusted_profit"],Customers:["buyers","new_buyers","returning_buyers","frequency","repeat_rate","aov"],Returns:["requests","requested_units","returned","restored_units"],Reviews:["reviews","rating","approved","pending","rejected"]};
const ranks:Record<Section,string>={Sales:"Channels",Finance:"Channels",Products:"Departments",Customers:"Spending",Returns:"Reasons",Inventory:"Locations",Purchasing:"Suppliers",Reviews:"Stars"};
const metric:Record<Section,string>={Sales:"net_sales",Finance:"adjusted_profit",Products:"net_sales",Customers:"buyers",Returns:"requests",Inventory:"available",Purchasing:"receipt_cost",Reviews:"approved"};
type Query={section:Section;a:string;b:string;grain:string;filters:Record<string,string>;comparison:string};
async function request(q:Query,signal:AbortSignal){
 const {data,error}=await supabase.rpc("pg_retail_report",{section:q.section,since:q.a||null,until_day:q.b,grain:q.grain,filters:q.filters}).abortSignal(signal);
 if(error||!data)throw Error(error?.code==="42501"?"Report access denied. Check your role and MFA session.":"Report unavailable. Retry or choose a shorter period.");
 return data as Report;
}
function csv(q:Query,r:Report,prior?:Report){
 const cell=(v:unknown)=>'"'+String(v??"Unavailable").replace(typeof v==="string"&&!/^-\d+\.\d{2}$/.test(v)?/^(?=\s*[=+@\-\t\r\n])/:/(?!)/,"'").replaceAll('"','""')+'"';
 const lines:unknown[][]=[["ProGear staging · Includes synthetic history",new Date().toISOString()],[sections[q.section],r.start,r.finish,"Asia/Manila",q.grain],...Object.entries(q.filters),[notes[q.section]]];
 if(prior)lines.push(["Comparison",prior.start,prior.finish,q.comparison]);
 const tables={...r.tables,...(prior?.tables.Overview?{"Comparison overview":prior.tables.Overview}:{})};
 for(const [label,rows] of Object.entries(tables)){
 if(!rows?.length)continue;
 const keys=Object.keys(rows[0]).filter(visible);
 lines.push([], [label],keys.map(k=>title(k)+(money.has(k)?" (PHP)":pct.has(k)?" (%)":"")));
 for(const row of rows)lines.push(keys.map(k=>money.has(k)&&typeof row[k]==="number"?row[k].toFixed(2):row[k]));
 }
 const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+lines.map(row=>row.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));a.download=q.section+"-"+r.start+"-"+r.finish+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}
function Cards({row,prior,keys}:{row?:Row;prior?:Row;keys:string[]}){
 if(!row)return null;
 return <div className="bi-cards">{keys.filter(k=>k in row).map(k=>{
 const current=row[k],prev=prior?.[k];
 return <article key={k}><span>{title(k)}</span><strong>{fmt(k,current)}</strong>{prior&&<small>{typeof current==="number"&&typeof prev==="number"&&pct.has(k)?(current-prev).toFixed(1)+" pp · ":typeof current==="number"&&typeof prev==="number"&&prev>0?((current-prev)/prev*100).toFixed(1)+"% · ":""}Prior {fmt(k,prev)}</small>}</article>
 })}</div>
}
function Bars({rows,k,label}:{rows:Row[];k:string;label:string}){
 const sorted=label==="Approved ratings"?rows:rows.filter(x=>typeof x[k]==="number").sort((a,b)=>Number(b[k])-Number(a[k]));
 if(!sorted.length)return null;
 const peak=Math.max(1,...sorted.map(r=>Math.abs(Number(r[k]))));
 const total=sorted.reduce((a,b)=>a+Number(b[k]),0);
 return <article className="bi-box"><h3>{label}</h3><p>{title(k)} · {money.has(k)?"PHP":"count"}</p>{sorted.slice(0,8).map((r,i)=><div key={i} className="bi-bar"><span>{r.label||"Unassigned"}</span><b>{fmt(k,r[k])}{total>0&&["Channels","Departments","Suppliers","Approved ratings"].includes(label)?" · "+(100*Number(r[k])/total).toFixed(1)+"%":""}</b><i><em style={{width:Math.abs(Number(r[k]))/peak*100+"%",background:Number(r[k])<0?"#ad5137":undefined}}/></i></div>)}</article>
}
const palette=["#197353","#d69e29","#c45949","#56768e","#9371b8"];
function Mix({rows,k,label,stack=false}:{rows:Row[];k:string;label:string;stack?:boolean}){
 if(!rows.length||rows.some(r=>typeof r[k]!=="number"||Number(r[k])<0))return null;
 const sum=rows.reduce((n,r)=>n+Number(r[k]),0);
 if(!sum)return null;
 const stops=rows.map((r,i)=>{
   const start=rows.slice(0,i).reduce((n,x)=>n+Number(x[k]),0)*100/sum;
   return palette[i%palette.length]+" "+start+"% "+(start+100*Number(r[k])/sum)+"%";
 });
 return <article className="bi-box"><h3>{label}</h3><div className={stack?"bi-stack":"bi-mix"}>
 <div aria-hidden style={{background:(stack?"linear-gradient(to right,":"conic-gradient(")+stops.join(",")+")"}}/>
 <section>{rows.map((r,i)=><div key={i} className="bi-line"><span><i style={{background:palette[i%palette.length]}}/>{r.label}</span><b>{fmt(k,r[k])} · {(Number(r[k])*100/sum).toFixed(1)}%</b></div>)}</section></div></article>
}
function Trend({rows,keys,grain}:{rows:Row[];keys:string[];grain:string}){
 const [selected,setSelected]=useState<number|null>(null);
 const series=keys.filter(k=>rows.some(r=>typeof r[k]==="number"));
 if(!series.length)return null;
 const values=rows.flatMap(r=>series.flatMap(k=>typeof r[k]==="number"?[Number(r[k])]:[]));
 const lo=Math.min(...values,0),hi=Math.max(1,...values);
 const times=rows.map(r=>Date.parse(r.label)),span=times.at(-1)!-times[0];
 const x=(i:number)=>span?24+552*(times[i]-times[0])/span:300,y=(v:number)=>158-(v-lo)*144/(hi-lo);
 const index=Math.min(selected??rows.length-1,rows.length-1);
 const gap=({day:1,week:7,month:31,quarter:92,year:366} as Record<string,number>)[grain]*86400000;
 const columns=keys[0]==="inbound"||keys[0]==="ordered";
 const width=Math.min(17,230/rows.length,span?220*gap/span:17);
 const label=series.map(title).join(" & ");
 return <article className="bi-box"><h3>{label}</h3><p>{money.has(series[0])?"PHP":series[0]==="rating"?"Stars":"Count"} by {grain} · gaps indicate no observations</p>
 {rows.length>1&&<><div className="bi-scale">{fmt(series[0],hi)}</div>
 <svg viewBox="0 0 600 170" role="img" tabIndex={0} aria-label={label+". Use arrow keys to inspect observations."} onKeyDown={e=>{
 if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();setSelected(Math.max(0,Math.min(rows.length-1,index+(e.key==="ArrowRight"?1:-1))))}
 }} onPointerMove={e=>{const b=e.currentTarget.getBoundingClientRect(),target=(e.clientX-b.left)/b.width*600;setSelected(times.reduce((best,_,i)=>Math.abs(target-x(i))<Math.abs(target-x(best))?i:best,0))}}>
 {[0,1,2,3,4].map(i=><path key={i} d={"M24 "+(14+i*36)+"h552"} stroke="#dee6df"/>)}
 {series.map((k,n)=><g key={k} stroke={palette[n]} fill="none" strokeWidth="2.5">
 {!columns&&<path d={rows.map((r,i)=>r[k]==null?"":(i&&rows[i-1][k]!=null&&times[i]-times[i-1]<=gap?"L":"M")+x(i)+" "+y(Number(r[k]))).join(" ")}/>}
 {rows.map((r,i)=>r[k]==null?null:columns?<rect key={i} x={x(i)+(n-1)*width} y={y(Number(r[k]))} width={width*.9} height={y(0)-y(Number(r[k]))} stroke="none" fill={palette[n]}/>:<circle key={i} cx={x(i)} cy={y(Number(r[k]))} r={i===index?5:rows.length>100?1:2.5} fill="white"/>)}</g>)}
 <path d={"M"+x(index)+" 8v150"} stroke="#495e56" strokeDasharray="4 4"/>
 </svg><div className="bi-scale">{fmt(series[0],lo)}</div>
 <div className="bi-line"><small>{rows[0].label}</small><small>{rows.at(-1)?.label}</small></div></>}
 <div aria-live="polite"><b>{rows[index].label}</b>{series.map((k,i)=><div className="bi-line" key={k}><span><i style={{background:palette[i]}}/>{title(k)}</span><b>{fmt(k,rows[index][k])}</b></div>)}</div></article>
}
function Unsold({rows,onReady}:{rows:Row[];onReady:()=>void}){
 const [catalog,setCatalog]=useState<Row[]|null>();
 useEffect(()=>{
   const controller=new AbortController();
   (async()=>{
     const all:Row[]=[];
     for(let offset=0;;offset+=100){
       const {data,error}=await supabase.from("products").select("id,name,image_url,slug").eq("is_active",true).order("id").range(offset,offset+99).abortSignal(controller.signal);
       if(error||!data)throw Error();
       all.push(...data.map(p=>({...p,label:p.name,net_units:0})));
       if(data.length<100)break;
     }
     if(!controller.signal.aborted)setCatalog(all);
   })().catch(()=>{if(!controller.signal.aborted)setCatalog(null)});
   return ()=>controller.abort();
 },[]);
 useEffect(()=>{if(catalog!==undefined)onReady()},[catalog,onReady]);
 if(!catalog?.length||rows.some(r=>r.id==null))return <p>{catalog===undefined?"Checking active catalog…":"Zero-sales coverage unavailable."}</p>;
 const sold=new Set(rows.map(r=>Number(r.id)));
 const missing=catalog.filter(p=>!sold.has(Number(p.id))).map(({id,label,slug,image_url,net_units})=>({id,label,slug,image_url,net_units}));
 return missing.length?<Grid label="Active products without sales" rows={missing}/>:<p>Every active product has a recognized sale line.</p>
}
function Coverage({rows}:{rows:Row[]}){
 if(!rows.length||rows.some(r=>!("cogs" in r)))return null;
 const affected=rows.filter(r=>r.cogs==null);
 const total=rows.reduce((n,r)=>n+Number(r.orders),0);
 const maximum=affected.reduce((n,r)=>n+Number(r.orders),0);
 return <div className="bi-note"><strong>FIFO coverage · {maximum===affected.length?total-maximum:"At least "+(total-maximum)} of {total} orders fully costed</strong>
 {maximum>0&&<p>{affected.length===maximum?maximum:affected.length+"–"+maximum} affected · {affected.map(r=>r.label+" ("+r.orders+" orders in group)").join(", ")}. Profit is unavailable for incomplete groups. Check Completed for fulfilled orders.</p>}</div>
}
const PrintContext = createContext(false);

// Keep column families together, repeating the report identifier on each band.
const families = [
 "orders completed units net_units aov return_rate",
 "gross discounts before_returns returns_value net_sales share",
 "cogs restored net_cogs gross_profit adjusted_profit margin",
 "tax delivery collections order_refunds refunds",
 "on_hand reserved available low_stock out_of_stock valuation",
 "ordered received outstanding partial order_value receipt_cost",
];
function PrintTable({label, rows}:{label:string; rows:Row[]}) {
 const keys = new Set(rows.flatMap(row => Object.keys(row).filter(visible)));
 const identity = ["label","sku","location"].filter(key => keys.delete(key));
 if (!identity.length && keys.size) {
   const first = Array.from(keys)[0];
   identity.push(first);
   keys.delete(first);
 }
 const capacity = 7 - identity.length;
 const bands:string[][] = [[]];
 function add(group:string[]) {
   for (let i=0; i<group.length; i+=capacity) {
     const part = group.slice(i,i+capacity);
     if (bands[bands.length-1].length + part.length > capacity) bands.push([]);
     bands[bands.length-1].push(...part);
   }
 }
 for (const family of families) add(family.split(" ").filter(key => keys.delete(key)));
 add(Array.from(keys));
 return <div className="bi-paper">{bands.map((band,index)=>{
   const columns = [...identity,...band];
   return <table key={index}>
     <colgroup>{columns.map(key=><col key={key} style={key==="label" && columns.length>1 ? {width:"22%"}:undefined}/>)}</colgroup>
     <thead>
       <tr><th colSpan={columns.length}>{label} · {rows.length.toLocaleString("en-PH")} {rows.length===1?"row":"rows"}{bands.length>1 && " · Column group "+(index+1)+" of "+bands.length}</th></tr>
       <tr>{columns.map(key=><th scope="col" key={key}>{key==="label"?label:title(key)}</th>)}</tr>
     </thead>
     <tbody>{rows.map((row,i)=><tr key={i}>{columns.map(key=>
       <td key={key} className={typeof row[key]==="number"?"bi-number":undefined}>{fmt(key,row[key])}</td>
     )}</tr>)}</tbody>
   </table>
 })}</div>
}
function Grid({label,rows}:{label:string;rows:Row[]}) {
 const printing = useContext(PrintContext);
 return <><ScreenGrid label={label} rows={rows}/>{printing && <PrintTable label={label} rows={rows}/>}</>;
}
function ScreenGrid({label,rows}:{label:string;rows:Row[]}){
 const [page,setPage]=useState(0),[sort,setSort]=useState(""),[asc,setAsc]=useState(false);
 const [search,setSearch]=useState("");
 if(label==="Overview")return <details className="bi-box"><summary>All measures</summary><dl className="bi-all">{Object.entries(rows[0]).filter(([k])=>visible(k)&&k!=="label").map(([k,v])=><div key={k}><dt>{title(k)}</dt><dd>{fmt(k,v)}</dd></div>)}</dl></details>;
 rows=rows.filter(r=>String(r.label).toLowerCase().includes(search.toLowerCase())||!search);
 const cols=["label",...Object.keys(rows[0]||{}).filter(k=>visible(k)&&k!=="label")];
 const list=sort?[...rows].sort((a,b)=>(asc?1:-1)*String(a[sort]).localeCompare(String(b[sort]),"en",{numeric:true})):rows;
 if(sort&&rows.some(r=>typeof r[sort]==="number"))list.sort((a,b)=>a[sort]==null?1:b[sort]==null?-1:(asc?1:-1)*(Number(a[sort])-Number(b[sort])));
 return <details className="bi-box"><summary>{label} · {rows.length}</summary>
 <input type="search" aria-label={"Search "+label} placeholder={"Search "+label.toLowerCase()} value={search} onChange={e=>{setPage(0);setSearch(e.target.value)}}/>
 {!rows.length&&<p>No matches.</p>}<div className="bi-scroll" tabIndex={0}><table><thead><tr>{cols.map(k=><th key={k}><button onClick={()=>{setAsc(sort===k?!asc:false);setSort(k);setPage(0)}}>{k==="label"?label:title(k)} {sort===k?asc?"↑":"↓":"↕"}</button></th>)}</tr></thead>
 <tbody>{list.slice(page*15,page*15+15).map((r,i)=><tr key={i}>{cols.map(k=><td key={k} className={typeof r[k]==="number"?"text-right":""}>{k==="label"&&typeof r.id==="number"&&<ProductArtwork className="bi-photo" product={{id:r.id,name:r.label,slug:String(r.slug||""),image_url:String(r.image_url||"")}}/>}{fmt(k,r[k])}</td>)}</tr>)}</tbody></table></div>
 {rows.length>15&&<div className="bi-line"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>{page+1} / {Math.ceil(rows.length/15)}<button disabled={(page+1)*15>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div>}</details>
}
export default function Analytics({permissions,onNavigate}:Props){
 const executive=!!onNavigate;
 const [catalogFor,setCatalogFor] = useState<Report>();
 const [printedAt,setPrintedAt] = useState("");
 useEffect(()=>{
   if(executive) return;
   const prepare = () => flushSync(()=>setPrintedAt(new Date().toLocaleString("en-PH",{
     timeZone:"Asia/Manila",dateStyle:"medium",timeStyle:"medium"
   })));
   const finish = () => setPrintedAt("");
   window.addEventListener("beforeprint",prepare);
   window.addEventListener("afterprint",finish);
   return ()=>{
     window.removeEventListener("beforeprint",prepare);
     window.removeEventListener("afterprint",finish);
   };
 },[executive]);
 const can=(key:string)=>permissions.includes("*")||permissions.includes(key);
 const allowed=(Object.keys(sections) as Section[]).filter(s=>s==="Reviews"?can("reviews.moderate"):can("reports."+gates[s]+".view"));
 const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Manila"});
 // Use the complete synthetic month during the December staging demonstration.
 const initial=today.startsWith("2026-12-") ? "Last month" : "Last 30 days";
 const [preset,setPreset]=useState(initial),[draft,setDraft]=useState(()=>range(initial,today));
 const [query,setQuery]=useState<Query>({section:allowed[0],a:draft[0],b:draft[1],grain:"day",filters:{},comparison:"Previous period"});
 const [response,setResponse]=useState<{q:Query;report?:Report;prior?:Report;stock?:Report;products?:Report;error?:string;partial?:boolean}>();
 const [choices,setChoices]=useState<Record<string,Row[]>>({});
 const stockAllowed=allowed.includes("Inventory"),productsAllowed=allowed.includes("Products");
 const section=query.section;
 const [attention,setAttention]=useState<Record<string,number|null>>({});
 useEffect(()=>{
   if(!executive)return;
   const c=new AbortController();
   (async()=>{
     const session=(await supabase.auth.getSession()).data.session;
     if(!session||c.signal.aborted)return;
     const res=await fetch(process.env.NEXT_PUBLIC_API_URL+"/orders/staff/attention",{headers:{Authorization:"Bearer "+session.access_token},signal:c.signal,cache:"no-store"});
     if(res.ok){const data=await res.json();if(!c.signal.aborted)setAttention(data)}
   })().catch(()=>{if(!c.signal.aborted)setAttention({})});
   return ()=>c.abort();
 },[executive,query]);
 useEffect(()=>{
 if(!section)return;
 const c=new AbortController();
 async function load(){
 try{
 const report=await request(query,c.signal);
 const dates=compare(query.a,query.b,query.comparison);
 const [prior,stock,products]=await Promise.allSettled([
 dates&&["Sales","Finance","Customers","Products","Returns","Purchasing"].includes(section)?request({...query,a:dates[0],b:dates[1]},c.signal):undefined,
 executive&&stockAllowed&&section!=="Inventory"?request({...query,section:"Inventory"},c.signal):undefined,
 executive&&productsAllowed?request({...query,section:"Products"},c.signal):undefined
 ]);
 if(c.signal.aborted)return;
 if(!Object.keys(query.filters).length||section==="Finance"){
 const options:Record<string,Row[]>={};
 for(const d of dimensions[section])options[d]=report.tables[dimensionKey[d]]||[];
 if(section==="Finance"&&query.filters.Status)options.Status=Array.from(new Set(["Completed",query.filters.Status,...(report.tables.Status||[]).map(r=>r.label)])).map(label=>({label}));
 setChoices(prev=>Object.keys(query.filters).length?{...options,...prev}:options);
 }
 setResponse({q:query,report,prior:prior.status==="fulfilled"?prior.value:undefined,stock:stock.status==="fulfilled"?stock.value:undefined,products:products.status==="fulfilled"?products.value:undefined,partial:[prior,stock,products].some(x=>x.status==="rejected")});
 }catch(err){if(!c.signal.aborted)setResponse({q:query,error:(err as Error).message})}
 }
 void load();return ()=>c.abort();
 },[query,section,executive,stockAllowed,productsAllowed]);
 if(!section)return executive?<div className="bi"><h2>Dashboard</h2><div className="bi-actions">{[["Sales & POS","sales.create"],["Customers","customers.view"],["Payments & Refunds","payments.collect"],["Online Orders & Fulfillment","orders.fulfillment.view"]].filter(([,p])=>can(p)).map(([label])=><button key={label} onClick={()=>onNavigate(label)}>{label}</button>)}</div></div>:<p>No reports available for this role.</p>;
 const ready=response?.q===query,r=ready?response.report:undefined,t=r?.tables||{},overview=t.Overview?.[0]??(section==="Returns"&&r?{label:"Returns",requests:0,requested_units:0,returned:0,restored_units:0} as Row:undefined),prior=ready?response?.prior:undefined;
 const inventory=section==="Inventory"?t:response?.stock?.tables;
 const products=section==="Products"?t:response?.products?.tables;
 const update=(patch:Partial<Query>)=>setQuery({...query,...patch});
 function changeRange(p:string,dates:[string,string]){
 setPreset(p);setDraft(dates);setChoices({});
 const [a,b]=dates;update({a,b,filters:section==="Finance"?{Status:"Completed"}:{},grain:!a||Date.parse(b)-Date.parse(a)>100*86400000?"month":"day"});
 }
 const best=t.Trend?.filter(x=>typeof x.net_sales==="number").sort((x,y)=>Number(y.net_sales)-Number(x.net_sales))[0];
 const refundRows=t["Processed refunds"]||[];
 const refunds=refundRows.reduce((sum,row)=>sum+Math.round(Number(row.refunds)*100),0)/100;
 const exportGate=section==="Reviews"?"reviews.moderate":"reports."+(section==="Finance"?"sales":gates[section])+".export";
 const comparison=compare(query.a,query.b,query.comparison);
 const showUnsold = section==="Products"&&!Object.keys(query.filters).length;
 const definitions = <>{notes[section]} {["Finance","Sales","Products"].includes(section)&&"Incomplete historical allocations are shown as unavailable. Completed returns follow original order dates."}</>;
 return <PrintContext.Provider value={!!printedAt}><div className={executive?"bi":"bi bi-report"}>
 <header className="bi-line"><div><div className="eyebrow">PROGEAR · ASIA/MANILA</div><h2>{executive?"Dashboard":"Reports & Analytics"}</h2></div>
 <div className="bi-actions"><button onClick={()=>update({})} disabled={!ready}>Refresh</button>
 {!executive&&<><button disabled={!r || (showUnsold && catalogFor!==r)} onClick={()=>window.print()}>Print</button>{can(exportGate)&&<button className="bi-primary" disabled={!r||!Object.values(t).some(rows=>rows?.length)} onClick={()=>r&&csv(query,r,prior)}>Export CSV</button>}</>}
 {executive&&["reports.dashboard.view","reports.inventory.view","reports.sales.view","reports.customers.view","reports.purchases.view","reports.profit_loss.view"].some(can)&&<button className="bi-primary" onClick={()=>onNavigate("Reports & Analytics")}>Open reports →</button>}</div></header>
 {!executive&&<nav aria-label="Report sections">{allowed.map(s=><button key={s} title={sections[s]} aria-label={sections[s]} aria-pressed={s===section} onClick={()=>{setChoices({});update({section:s,filters:s==="Finance"?{Status:"Completed"}:{}})}}>{s}</button>)}</nav>}
 <div className="bi-tools">
 <button onClick={()=>{changeRange(initial,range(initial,today));setQuery(q=>({...q,comparison:"Previous period"}))}}>Reset filters</button>
 <label>Reporting period<select value={preset} onChange={e=>e.target.value==="Custom"?setPreset("Custom"):changeRange(e.target.value,range(e.target.value,today))}>{dates.map(d=><option key={d}>{d}</option>)}</select></label>
 {preset==="Custom"&&<form onSubmit={e=>{e.preventDefault();changeRange("Custom",draft)}}>{["From","Through"].map((l,i)=><label key={l}>{l}<input type="date" required min={i?draft[0]:"1900-01-01"} max={today} value={draft[i]} onChange={e=>setDraft(i?[draft[0],e.target.value]:[e.target.value,draft[1]])}/></label>)}<button>Apply</button></form>}
 {!["Products","Customers"].includes(section)&&<label>Group dates<select value={query.grain} onChange={e=>update({grain:e.target.value})}>{["day","week","month","quarter","year"].map(g=><option value={g} key={g}>{title(g)}</option>)}</select></label>}
 {query.a&&!["Inventory","Reviews"].includes(section)&&<label>Compare with<select value={query.comparison} onChange={e=>update({comparison:e.target.value})}>{["Previous period","Year over year","None"].map(x=><option key={x}>{x}</option>)}</select></label>}
 {!executive&&dimensions[section].map(d=>choices[d]?.length?<label key={d}>{d}<select value={query.filters[d]||""} onChange={e=>{const filters={...query.filters};if(e.target.value)filters[d]=e.target.value;else delete filters[d];update({filters})}}><option value="">All</option>{choices[d].map((v,i)=><option key={i} value={String(d==="Product"?v.id:v.label)}>{v.label}</option>)}</select></label>:null)}
 {!!Object.keys(query.filters).length&&<button onClick={()=>update({filters:{}})}>Clear filters</button>}
 </div>
 {!ready?<p role="status">Calculating {sections[section].toLowerCase()}…</p>:response?.error?<p role="alert">{response.error}</p>:r&&<>
 {printedAt && <header className="bi-paper">
   <strong>PROGEAR PH · SPORTS CENTER</strong>
   <h1>{sections[section]}</h1>
   <p>{r.start} – {r.finish} · {title(query.grain)}{prior && " · "+query.comparison} · Generated {printedAt} (Asia/Manila)</p>
   <p>Filters · {Object.entries(query.filters).map(([key,value])=>{
     const option = choices[key]?.find(row=>String(row.id)===value);
     return key+" = "+(option ? option.label+" ("+value+")" : value);
   }).join(" · ") || "All records in period"}</p>
   <p>Staging · Includes synthetic historical data · PHP · Not connected to OmniSpace</p>
 </header>}
 <div className="bi-line bi-screen"><h3>{sections[section]}</h3><span>{r.start} – {r.finish} · Manila</span></div>
 {prior&&comparison&&<small>Compared with {prior.start} – {prior.finish}{!prior.tables.Overview?.length?" · No matching prior records":""}</small>}
 {response?.partial&&<p role="alert">Some supporting reports could not load. Refresh to retry.</p>}
 {!overview&&<article className="bi-box"><h3>{section==="Reviews"?"No reviews in this period":"No matching records"}</h3><p>Try a different period or clear filters.</p></article>}
 {query.b>"2026-11-30"&&<small>Staging · Synthetic history through 30 Nov 2026. Later activity is limited. Comparisons spanning this cutoff may overstate declines.</small>}
 {Object.keys(query.filters).length>0&&<strong className="bi-screen">{Object.entries(query.filters).map(([k,v])=>k+" · "+(choices[k]?.find(row=>String(row.id)===v)?.label||v)).join(" / ")}</strong>}
 <Cards row={overview} prior={prior?.tables.Overview?.[0]} keys={executive&&section==="Sales"?["net_sales","gross_profit","adjusted_profit","margin","completed","aov","orders","return_rate"]:main[section]}/>
 {["Sales","Finance","Returns"].includes(section)&&<div className="bi-line bi-note"><strong>Successful refunds · processing date</strong><b>{fmt("refunds",refunds)}</b></div>}
 {(t.Trend || section==="Sales") && <div className="bi-panels bi-trend">
 {t.Trend&&<Trend grain={query.grain} key={query.a+section+query.grain} rows={t.Trend} keys={section==="Sales"||section==="Finance"?["net_sales","adjusted_profit"]:section==="Inventory"?["inbound","outbound"]:section==="Purchasing"?["ordered","received"]:section==="Reviews"?["rating"]:["requests","returned"]}/>}
 {section==="Sales"&&<Mix rows={t.Channels||[]} label="Net sales by channel" k="net_sales"/>}
 </div>}
 {executive&&<article className="bi-box"><h3>Needs attention · live queues</h3><div className="bi-actions">
 {[
 ["Pending store acceptance","Online Orders & Fulfillment","orders.fulfillment.view"],
 ["Awaiting fulfillment","Online Orders & Fulfillment","orders.fulfillment.view"],
 ["Pending payments","Payments & Refunds","payments.collect"],
 ["Open purchase orders","Suppliers & Purchasing","purchases.view"],
 ["Pending returns","Returns & Cancellations","returns.view"],
 ["Pending reviews","Reviews & Feedback","reviews.moderate"]
 ].filter(([, ,permission])=>can(permission)).map(([label,target])=><button key={label} onClick={()=>onNavigate(target)}>{label} · {attention[label]??"View"} →</button>)}</div></article>}
 {executive&&section!=="Inventory"&&inventory?.Overview&&<><h3>Inventory today · variant locations</h3><Cards row={inventory.Overview[0]} keys={["valuation","available","low_stock","out_of_stock"]}/></>}
 {executive&&inventory?.Overview&&can("inventory.view")&&<div className="bi-line bi-note"><span>{inventory.Overview[0].out_of_stock} variant locations have no available units.</span><button onClick={()=>onNavigate("Inventory")}>Inspect stock →</button></div>}
 {overview&&<Coverage rows={t.Status||[]}/>}
 {!executive&&best&&<div className="bi-line"><span>Highest net sales · {query.grain} starting {best.label}</span><strong>{fmt("net_sales",best.net_sales)}</strong></div>}
 <div className="bi-panels">
 {section==="Customers"&&overview&&<Mix label="Identified buyers" k="buyers" rows={[{label:"New",buyers:overview.new_buyers},{label:"Returning",buyers:overview.returning_buyers}]}/>}
 {section==="Finance"&&overview&&<article className="bi-box"><h3>Merchandise to adjusted profit</h3>{["gross","discounts","returns_value","net_sales","net_cogs","adjusted_profit"].map(k=><div className="bi-line" key={k}><span>{["discounts","returns_value","net_cogs"].includes(k)?"Less ":""}{title(k)}</span><b>{fmt(k,overview[k])}</b></div>)}</article>}
 {inventory?.Overview?.map(row=><Mix key="health" label="Stock health · all variant locations today" k="records" stack rows={["healthy","low_stock","out_of_stock"].map(k=>({label:title(k),records:row[k]}))}/>)}
 {section==="Inventory"&&<Bars rows={t["Stock aging"]||[]} k="units" label="FIFO units by age"/>}
 {section==="Reviews"&&<><Bars rows={[5,4,3,2,1].map(n=>({label:n+" stars",approved:t.Stars?.find(r=>Number(r.label)===n)?.approved??0}))} label="Approved ratings" k="approved"/>
 {["Products","Departments"].map(group=>{const ranked=(t[group]||[]).filter(r=>Number(r.approved)>=3&&r.rating!=null).sort((a,b)=>Number(b.rating)-Number(a.rating));return <article className="bi-box" key={group}><h3>{group} · 3+ approved reviews</h3>{!ranked.length&&<p>Insufficient approved ratings.</p>}{ranked.slice(0,8).map((r,i)=><div className="bi-line" key={i}><span>{r.label}</span><b>{r.rating} / 5 · {r.approved} reviews</b></div>)}</article>})}</>}
 {prior?.tables.Overview?.[0]&&overview&&<Bars rows={[{...overview,label:"Current"},{...prior.tables.Overview[0],label:"Previous"}]} label="Period comparison" k={main[section][0]}/>}
 {!["Sales","Reviews"].includes(section)&&<Bars rows={t[ranks[section]]||[]} label={ranks[section]} k={metric[section]}/>}
 {executive&&<Bars rows={products?.Departments||[]} label="Departments" k="net_sales"/>}
 {products?.Products&&<Bars rows={products.Products} label="Best sellers" k="net_units"/>}
 {section==="Products"&&<><Bars rows={t.Products||[]} label="Sales leaders" k="net_sales"/><Bars rows={[...(t.Products||[])].sort((a,b)=>Number(a.net_units)-Number(b.net_units)).slice(0,8)} label="Slow sellers · lowest net units" k="net_units"/></>}
 {!executive&&refundRows.length>0&&<Trend grain={query.grain} rows={refundRows} keys={["refunds"]}/>}
 {!executive&&section==="Sales"&&t.Trend&&<Trend grain={query.grain} rows={t.Trend} keys={["gross","before_returns"]}/>}
 </div>
 {showUnsold&&<Unsold rows={t.Products||[]} onReady={()=>setCatalogFor(r)}/>}
 {printedAt && prior?.tables.Overview?.length ? <PrintTable label="Comparison overview" rows={prior.tables.Overview}/> : null}
 {printedAt && <section className="bi-paper bi-note"><h3>Definitions and coverage</h3>{definitions}</section>}
 <details className="bi-note"><summary>Definitions and coverage</summary>{definitions}</details>
 {!executive&&Object.entries(t).sort(([a],[b])=>a==="Overview"?-1:b==="Overview"?1:a.localeCompare(b)).map(([k,rows])=>rows?.length?<Grid key={JSON.stringify(query)+k} label={k} rows={rows}/>:null)}
 {executive&&<div className="bi-actions">{[["Products","products.view"],["Online Orders & Fulfillment","orders.fulfillment.view"],["Suppliers & Purchasing","purchases.view"],["Reviews & Feedback","reviews.moderate"]].filter(([,p])=>can(p)).map(([label])=><button key={label} onClick={()=>onNavigate(label)}>{label} →</button>)}</div>}
 </>}
 </div></PrintContext.Provider>
}
