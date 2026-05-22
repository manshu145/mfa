import { Card, CardContent } from "@/components/ui/card";

export const metadata = { title: "Sign in" };

/**
 * Placeholder. Real auth is wired up in the next step.
 */
export default function LoginPage() {
  return (
    <Card>
      <CardContent className="p-8 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Auth flow ships in the next step.
        </p>
      </CardContent>
    </Card>
  );
}
