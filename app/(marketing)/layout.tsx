import { SiteHeader } from '@/components/site-header';

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <footer className="border-t py-8">
        <div className="mx-auto max-w-6xl px-4 text-sm text-muted-foreground">
          <p>Memora. Built with Next.js, Supabase, Drizzle, and a three-provider AI fallback.</p>
        </div>
      </footer>
    </div>
  );
}
