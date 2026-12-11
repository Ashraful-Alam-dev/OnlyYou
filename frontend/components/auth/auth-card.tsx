import { FloatingHearts } from "@/components/brand/floating-hearts";
import { FadeIn } from "@/components/motion/fade-in";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/** The centred card every auth page sits in. */
export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="bg-love relative flex flex-1 items-start justify-center px-4 py-10 sm:items-center">
      <FloatingHearts />
      <FadeIn className="relative w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {children}
            {footer && <div className="text-center text-sm text-muted-foreground">{footer}</div>}
          </CardContent>
        </Card>
      </FadeIn>
    </div>
  );
}

/** Skeleton shaped like an auth card with `fields` inputs (D-017 rule 1). */
export function AuthCardSkeleton({ fields = 2 }: { fields?: number }) {
  return (
    <div className="flex flex-1 items-start justify-center px-4 py-10 sm:items-center">
      <div className="w-full max-w-md space-y-6 rounded-xl border p-6" aria-busy aria-label="Loading">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
        {Array.from({ length: fields }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}

/** Skeleton for the form part only (inside a real card, while search params resolve). */
export function FormSkeleton({ fields = 2 }: { fields?: number }) {
  return (
    <div className="space-y-6" aria-busy aria-label="Loading">
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-full" />
        </div>
      ))}
      <Skeleton className="h-9 w-full" />
    </div>
  );
}
