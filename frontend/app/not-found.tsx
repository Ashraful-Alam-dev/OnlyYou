import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { FadeIn } from "@/components/motion/fade-in";

export default function NotFound() {
  return (
    <FadeIn className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-24 text-center">
      <div className="text-6xl">🥀</div>
      <h1 className="text-2xl font-bold">Page not found.</h1>
      <p className="text-muted-foreground">The link may be wrong or old.</p>
      <Link href="/" className={buttonVariants()}>
        Back to OnlyYou
      </Link>
    </FadeIn>
  );
}
