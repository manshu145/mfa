import { Card, CardContent } from "@/components/ui/card";

export const metadata = { title: "Dashboard" };

/**
 * Placeholder. The real dashboard ships once auth + DB schema are in place.
 */
export default function DashboardPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
      <Card className="mt-6">
        <CardContent className="p-8">
          <p className="text-muted-foreground">
            The full dashboard ships after the auth and DB steps.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
