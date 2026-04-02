import { DashboardI18nProvider } from "@/components/dashboard/dashboard-i18n-provider";
import Sidebar from "@/components/dashboard/sidebar";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { resolveDashboardLocale } from "@/lib/i18n/resolve-dashboard-locale";
import { cookies } from "next/headers";
import { Suspense } from "react";

export async function generateMetadata() {
  const locale = await resolveDashboardLocale();
  const d = getDictionary(locale);
  return {
    title: d.dashboard.meta.title,
    description: d.dashboard.meta.description,
  };
}

export default async function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const metadataCookie = cookieStore.get("metadata");
  const locale = await resolveDashboardLocale();

  const inner = (
    <div className="bg-[#050509] min-h-screen font-sans antialiased text-zinc-100 selection:bg-zinc-800 flex">
      {metadataCookie?.value ? (
        <>
          <Suspense
            fallback={
              <aside className="w-64 border-r border-white/5 bg-[#050509] hidden md:flex h-screen fixed left-0 top-0 z-40 animate-pulse" />
            }
          >
            <Sidebar />
          </Suspense>
          <div className="flex-1 flex flex-col md:ml-64 relative min-h-screen transition-all duration-300">
            <main className="flex-1">{children}</main>
          </div>
        </>
      ) : (
        children
      )}
    </div>
  );

  if (!metadataCookie?.value) {
    return inner;
  }

  return (
    <DashboardI18nProvider initialLocale={locale}>{inner}</DashboardI18nProvider>
  );
}
