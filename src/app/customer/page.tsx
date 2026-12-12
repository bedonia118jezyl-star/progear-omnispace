"use client";

import Link from "next/link";

const categories = [
  { name: "Sports Equipment", description: "Gear for training, practice, and competition." },
  { name: "Sports Apparel", description: "Clothing for active days and team play." },
  { name: "Sports Footwear", description: "Footwear for different sports and activities." },
  { name: "Fitness & Training", description: "Essentials for workouts and conditioning." },
];

export default function CustomerPage() {
  return (
    <main className="min-h-screen bg-[#f7f8fa] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5">
          <Link href="/customer" className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-slate-900 text-sm font-black text-white">PG</span>
            <span><strong className="block text-lg leading-tight">ProGear PH</strong><span className="text-[10px] font-semibold tracking-[.2em] text-slate-500">SPORTS CENTER</span></span>
          </Link>
          <Link href="/managerial" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50">Staff portal</Link>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-10 px-5 py-16 md:grid-cols-[1.2fr_.8fr] md:items-center md:py-24">
        <div>
          <p className="text-xs font-bold tracking-[.22em] text-slate-500">YOUR SPORTS. YOUR GEAR.</p>
          <h1 className="mt-4 max-w-2xl text-4xl font-black leading-tight tracking-tight sm:text-5xl">Get ready to play.</h1>
          <p className="mt-5 max-w-xl text-base leading-7 text-slate-600">Welcome to ProGear PH Sports Center. We're preparing an online shopping experience for sports equipment, apparel, footwear, and training essentials.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#categories" className="rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-700">Explore categories</a>
            <a href="#updates" className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Store updates</a>
          </div>
        </div>
        <div className="rounded-3xl bg-slate-900 p-8 text-white shadow-xl">
          <p className="text-xs font-bold tracking-[.2em] text-slate-300">PROGEAR PH</p>
          <div className="mt-8 grid grid-cols-2 gap-3">
            {["TRAIN", "COMPETE", "PERFORM", "REPEAT"].map((word) => <div key={word} className="flex min-h-28 items-end rounded-2xl border border-white/15 bg-white/5 p-4 text-sm font-bold tracking-widest">{word}</div>)}
          </div>
          <p className="mt-6 text-sm leading-6 text-slate-300">A customer storefront foundation. Product browsing, customer accounts, cart, and checkout will be connected as development continues.</p>
        </div>
      </section>

      <section id="categories" className="mx-auto max-w-7xl px-5 pb-16">
        <div className="mb-6"><p className="text-xs font-bold tracking-[.2em] text-slate-500">SHOP BY CATEGORY</p><h2 className="mt-2 text-2xl font-bold">Find your game</h2></div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {categories.map((category, index) => <article key={category.name} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><div className="mb-5 grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-sm font-black text-slate-700">0{index + 1}</div><h3 className="font-bold">{category.name}</h3><p className="mt-2 text-sm leading-6 text-slate-500">{category.description}</p></article>)}
        </div>
      </section>

      <section id="updates" className="border-y border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-5 py-10 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="font-bold">Online store coming together</h2><p className="mt-1 text-sm text-slate-500">This is the initial customer-side preview while shopping features are under development.</p></div>
          <span className="w-fit rounded-full bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">Storefront preview</span>
        </div>
      </section>

      <footer className="mx-auto max-w-7xl px-5 py-8 text-xs text-slate-500">© 2026 ProGear PH Sports Center. All rights reserved.</footer>
    </main>
  );
}
