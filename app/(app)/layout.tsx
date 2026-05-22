import { requireSessionUser } from '@/src/lib/auth/session';
import { AppSidebar } from '@/components/app-sidebar';
import { AppTopbar } from '@/components/app-topbar';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSessionUser();
  const fullName =
    (user.user_metadata?.full_name as string | undefined) ??
    (user.user_metadata?.name as string | undefined) ??
    null;

  return (
    <div className="flex min-h-screen">
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <AppTopbar email={user.email ?? 'unknown'} fullName={fullName} />
        <main className="flex-1 px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
