import { Card, CardContent } from "@/components/ui/card";

export const metadata = { title: "Create your account" };

/**
 * Placeholder. Real signup is wired up in the next step.
 */
export default function SignupPage() {
  return (
    <Card>
      <CardContent className="p-8 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Auth flow ships in the next step.
        </p>
      </CardContent>
    </Card>
  );
}
