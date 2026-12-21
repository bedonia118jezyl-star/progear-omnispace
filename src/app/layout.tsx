import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "ProGear PH | Sports Center",
  description: "Academic demonstration environment for ProGear PH Sports Center. Contains synthetic project data.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <div
          data-hosted-notice={process.env.VERCEL === "1" ? "true" : undefined}
          role="note"
          aria-label="Academic demonstration data notice"
          style={{
            background: "#fff1c7",
            borderBottom: "1px solid #e9d99e",
            color: "#4d421c",
            fontSize: "12px",
            fontWeight: 600,
            lineHeight: 1.4,
            padding: "8px 16px",
            textAlign: "center",
          }}
        >
          Academic demonstration environment · Contains synthetic project data · Not connected to OmniSpace
        </div>
        {children}
      </body>
    </html>
  );
}
