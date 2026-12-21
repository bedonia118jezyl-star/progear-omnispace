import type { NextConfig } from "next";

// This release branch is exclusively deployed to ProGear-Staging-v2.
// Fail closed for hosted builds, including Vercel's public-domain "Production" environment.
if (process.env.VERCEL === "1" || process.env.VERCEL_ENV) {
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const api = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
  if (process.env.NEXT_PUBLIC_PROGEAR_ENV !== "staging" ||
      supabase !== "https://wdhtqcsfprttjfidvyzq.supabase.co" ||
      api !== "https://progear-api-staging.onrender.com") {
    throw new Error("This staging release must target ProGear-Staging-v2 and its staging API.");
  }
  console.info("[ProGear] Verified hosted staging-only Supabase and API endpoints.");
}

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        condition: { path: /src\/app\/globals\.css$/ },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
