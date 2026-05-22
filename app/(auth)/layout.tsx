import Link from 'next/link';
import { Brain } from 'lucide-react';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-background via-background to-primary/5">
      <header className="px-6 py-6">
        <Link href="/" className="inline-flex items-center gap-2">
          <Brain className="h-6 w-6 text-primary" aria-hidden="true" />
          <span className="text-lg font-semibold">Memora</span>
        </Link>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
