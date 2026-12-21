"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { customerSupabase } from "../../lib/customer-supabase";
import css from "./reviews.module.css";

type Rating = { n: number; mean: number; synthetic_n?: number };
type Entry = { id: number; rating: number; review_text: string | null; created_at: string };
type Published = Entry & { verified: boolean; management_reply?: string | null; synthetic_batch?: string | null; management_reply_synthetic?: boolean };
type Purchase = { product_id: number; name: string; eligible: boolean; review: (Entry & { status: string }) | null };
type State = {
  ratings?: Record<number, Rating>;
  mine?: Purchase[];
  signedIn: boolean;
  failed: boolean;
  privateError: boolean;
  revision: number;
  reload: () => void;
};
const Reviews = createContext<State | null>(null);
function useReviews() {
  const context = useContext(Reviews);
  if (!context) throw Error("Missing review context");
  return context;
}
const date = (value: string) => new Date(value).toLocaleDateString("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" });

export function ReviewProvider({ token, children }: { token: string | null; children: ReactNode }) {
  const [revision, refresh] = useState(0);
  const [summary, setSummary] = useState<{ ratings?: Record<number, Rating>; failed: boolean }>({ failed: false });
  const [personal, setPersonal] = useState<{ owner: string; items?: Purchase[]; error: boolean }>();
  useEffect(() => {
    let current = true;
    async function load() {
      const { data, error } = await customerSupabase.rpc("pg_review_catalog_v1");
      if (current) setSummary(error ? { failed:true } : { ratings:data, failed:false });
    }
    void load();
    return () => { current = false; };
  }, [revision]);
  useEffect(() => {
    if (!token) return;
    let current = true;
    const owner = token;
    async function load() {
      const { data, error } = await customerSupabase.rpc("pg_review_mine_v1");
      if (current) setPersonal({owner, items:error ? undefined : data, error:!!error});
    }
    void load();
    return () => { current = false; };
  }, [token, revision]);
  const own = personal?.owner === token ? personal : undefined;
  return <Reviews.Provider value={{...summary, signedIn:!!token, mine:own?.items, privateError:!!own?.error, revision, reload:()=>refresh(v=>v+1)}}>{children}</Reviews.Provider>;
}

function RatingLabel({ score }: {score?: Rating}) {
  return score?.n ? <span className={css.summary}><span aria-hidden="true">★</span> {Number(score.mean).toFixed(2)} / 5 · {score.n} {score.n===1?"review":"reviews"}{Boolean(score.synthetic_n) && <span> · {score.synthetic_n} synthetic</span>}</span> : <span className={css.muted}>No reviews yet</span>;
}
export function ProductRating({ id }: {id:number}) {
  const {ratings,failed} = useReviews();
  if (!ratings) return <span className={css.muted}>{failed?"Ratings unavailable":"Loading ratings…"}</span>;
  return <RatingLabel score={ratings[id]}/>;
}

function Manage({ item }: {item:Purchase}) {
  const {reload} = useReviews();
  const review = item.review;
  const [mode, setMode] = useState<"edit"|"delete"|"idle">("idle");
  const [stars, setStars] = useState(review?.rating || 0);
  const [text, setText] = useState(review?.review_text || "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save() {
    if (busy) return;
    const deleting = mode === "delete";
    if (!deleting && (!stars || !text.trim())) {setMessage("Choose a rating and write a review.");return;}
    setBusy(true);
    try {
      const {error} = await customerSupabase.rpc("pg_review_write_v1", {
        action:deleting?"delete":review?"edit":"create", item:item.product_id,
        review_id:review?.id ?? null, stars:deleting?null:stars, body:deleting?null:text.trim()
      });
      if (error) {
        setMessage(error.code==="23505"?"You already reviewed this product. Refresh to see your review.":error.code==="42501"?"Please sign in again as a customer.":"Could not save this change. Check your purchase and try again.");
        reload();
        return;
      }
      setMode("idle");
      setMessage(deleting?"Review deleted.":"Saved. Your review is pending moderation.");
      reload();
    } finally { setBusy(false); }
  }
  return <div className={css.manage}>
    {review && <><div className={css.meta}><b>{review.status}</b> · {review.rating}/5 · {date(review.created_at)}</div>
      <p>{review.review_text}</p></>}
    {mode==="idle" ? <div className={css.actions}>
      {item.eligible && <button type="button" onClick={()=>{setMode("edit");setMessage("");setStars(review?.rating||0);setText(review?.review_text||"");}}>{review?"Edit review":"Write a review"}</button>}
      {review && <button type="button" onClick={()=>{setMessage("");setMode("delete");}}>Delete</button>}
    </div> : <form onSubmit={event=>{event.preventDefault();void save();}}>
      {mode==="delete" ? <p>Delete your review of {item.name}?</p> : <>
        <fieldset disabled={busy}><legend>Your rating · {stars ? stars+" out of 5":"Choose 1–5 stars"}</legend>
          <div className={css.stars}>{[1,2,3,4,5].map(n=><button key={n} type="button" aria-label={n===1?"1 star":n+" stars"} aria-pressed={stars===n} data-lit={n<=stars} onClick={()=>setStars(n)}>{n<=stars?"★":"☆"}</button>)}</div>
        </fieldset>
        <label>Your review<textarea required disabled={busy} maxLength={2000} rows={4} placeholder="How did it fit or perform?" value={text} onChange={e=>setText(e.target.value)}/></label>
        <small>{text.length}/2000 · Keep personal details private. New and edited reviews need approval before publication.</small>
      </>}
      <div className={css.actions}><button type="submit" disabled={busy}>{busy?"Saving…":mode==="delete"?"Confirm deletion":review?"Submit changes":"Submit review"}</button>
      <button type="button" disabled={busy} onClick={()=>{setMode("idle");setMessage("");}}>Cancel</button></div>
    </form>}
    {message && <p role="status">{message}</p>}
  </div>;
}

function LoadingMine() {
  const {privateError,reload}=useReviews();
  return privateError?<p role="alert">Could not load your reviews. <button type="button" onClick={reload}>Try again</button></p>:<p role="status">Checking completed purchases…</p>;
}
export function MyReviews() {
  const {mine,reload} = useReviews();
  return <section className={css.panel} aria-label="My Reviews">
    <div className={css.heading}><h2>My Reviews</h2><button type="button" onClick={reload}>Refresh</button></div>
    {!mine ? <LoadingMine/> : <>
      {!mine.some(i=>i.review) && <p>No reviews submitted yet. You can review each product once after a completed purchase.</p>}
      {mine.map(item=><article className={css.row} key={item.product_id}><h3>{item.name}</h3>
        <Manage item={item}/></article>)}
    </>}
  </section>;
}
export function OrderReview({ id, open }: {id:number; open:()=>void}) {
  const {mine}=useReviews();
  const item=mine?.find(i=>i.product_id===id);
  return item?.eligible?<button className={css.order} type="button" onClick={open}>{item.review?"Manage review":"Review product"}</button>:null;
}

export function ProductReviews({id,signIn}:{id:number;signIn:()=>void}) {
  const {signedIn,mine,revision,reload}=useReviews();
  const [rows,setRows]=useState<Published[]|null>();
  const [filter,setFilter]=useState(0);
  const [sort,setSort]=useState("new");
  const [limit,setLimit]=useState(6);
  useEffect(()=>{
    let active=true;
    async function load(){
      const {data,error}=await customerSupabase.rpc("pg_review_catalog_v1",{item:id});
      if(active)setRows(error?null:data);
    }
    void load();
    return ()=>{active=false;};
  },[id,revision]);
  const own=mine?.find(i=>i.product_id===id);
  const visible=(rows||[]).filter(r=>!filter||r.rating===filter).sort((a,b)=>
    (sort==="high"?b.rating-a.rating:sort==="low"?a.rating-b.rating:0)||Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id);
  return <section className={css.panel} aria-label="Customer reviews">
    <h3>Customer reviews</h3>
    {rows===undefined?<p role="status">Loading reviews…</p>:rows===null?<p role="alert">Reviews unavailable. <button type="button" onClick={reload}>Try again</button></p>:<>
      <RatingLabel score={{n:rows.length,mean:rows.length?rows.reduce((a,r)=>a+r.rating,0)/rows.length:0,synthetic_n:rows.filter(r=>r.synthetic_batch).length}}/>
      {rows.some(r=>r.synthetic_batch) && <p className={css.muted}>Includes synthetic historical feedback linked to recorded demo purchases, not genuine customer endorsements.</p>}
      {[5,4,3,2,1].map(n=>{const count=rows.filter(r=>r.rating===n).length;return <div key={n} className={css.bar}><span>{n} ★</span><progress aria-label={n+" star reviews"} value={count} max={rows.length||1}/><span>{count}</span></div>})}
      {rows.length>0 && <div className={css.controls}>
        <label>Sort by<select value={sort} onChange={e=>{setSort(e.target.value);setLimit(6);}}><option value="new">Newest</option><option value="high">Highest rating</option><option value="low">Lowest rating</option></select></label>
        <label>Rating<select value={filter} onChange={e=>{setFilter(Number(e.target.value));setLimit(6);}}><option value="0">All ratings</option>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} {n===1?"star":"stars"}</option>)}</select></label>
      </div>}
      {rows.length>0&&!visible.length&&<p>No reviews match this rating.</p>}
      {visible.slice(0,limit).map(r=><article className={css.row} key={r.id}>
        <strong>{r.synthetic_batch?"Synthetic historical feedback":"ProGear customer"}</strong> {r.verified&&<span className={css.badge}>{r.synthetic_batch?"✓ Historical purchase verified":"✓ Verified purchase"}</span>}
        <div className={css.meta}><span aria-label={r.rating+" out of 5 stars"}>{"★".repeat(r.rating)}{"☆".repeat(5-r.rating)}</span> · {date(r.created_at)}</div>
        <p>{r.review_text}</p>
        {r.management_reply && <aside style={{borderLeft:"3px solid #65923e",background:"#f2f7ed",padding:"12px",marginTop:12}}>
          <strong>{r.management_reply_synthetic?"Synthetic management reply":"ProGear management"}</strong><p>{r.management_reply}</p>
        </aside>}</article>)}
      {visible.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+6)}>Show more reviews</button>}
    </>}
    <div className={css.row}><h4>Your review</h4>
      {!signedIn?<button type="button" onClick={signIn}>Sign in to check eligibility</button>:!mine?<LoadingMine/>:own?<Manage item={own}/>:<p>Complete a purchase of this product to review it.</p>}
    </div>
  </section>;
}
