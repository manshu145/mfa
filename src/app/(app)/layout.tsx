/**
 * App shell layout (protected). Auth gating, sidebar, and topbar are wired
 * in the Auth + App-shell steps. Kept minimal here so the placeholder page
 * still renders during scaffold validation.
 */
export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <main className="flex-1">{children}</main>
    </div>
  );
}
