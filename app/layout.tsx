import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import Script from "next/script";
import { assertCriticalServerEnv } from "@/lib/security/critical-env";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Zedchat - Sign in",
  description:
    "Instantly resolve customer questions with an assistant that reads your docs and speaks with empathy.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  assertCriticalServerEnv();

  return (
    <html lang="en">
      <body
        className={`${inter.variable} bg-[#050509] min-h-screen flex flex-col p-0 antialiased text-zinc-100 selection:bg-zinc-800 font-sans`}
      >
        <div className="fixed inset-0 -z-20 pointer-events-none">
  {/* Unicorn-animaatio */}
  <div className="w-full h-full opacity-20">
    <div
      data-us-project="NMlvqnkICwYYJ6lYb064"
      className="absolute w-full h-full left-0 top-0"
    />
  </div>

  {/* ✅ Liila sävytys overlay (lähellä #7658ef) */}
  <div
    className="absolute inset-0"
    style={{
      background:
        "radial-gradient(circle at 50% 35%, rgba(118, 88, 239, 0.22) 0%, rgba(118, 88, 239, 0.10) 28%, rgba(118, 88, 239, 0.00) 68%)",
      mixBlendMode: "screen",
    }}
  />

  {/* Tumma fade päällä kuten ennen */}
  <div className="absolute inset-0 bg-linear-to-t from-[#050509] via-transparent to-transparent opacity-80" />
</div>
        {children}

        <Script
          id="unicorn-studio"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `!function(){if(!window.UnicornStudio){window.UnicornStudio={isInitialized:!1};var i=document.createElement("script");i.src="https://cdn.jsdelivr.net/gh/hiunicornstudio/unicornstudio.js@v1.4.29/dist/unicornStudio.umd.js",i.onload=function(){window.UnicornStudio.isInitialized||(UnicornStudio.init(),window.UnicornStudio.isInitialized=!0)},(document.head || document.body).appendChild(i)}}();`,
          }}
        />
      </body>
    </html>
  );
}
