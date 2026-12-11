import Link from "next/link";
import { HeartHandshakeIcon, MessageCircleHeartIcon, ShieldCheckIcon, SparklesIcon } from "lucide-react";
import { FloatingHearts } from "@/components/brand/floating-hearts";
import { RingDemo } from "@/components/brand/ring-demo";
import { FadeIn, Stagger, StaggerItem } from "@/components/motion/fade-in";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const FEATURES = [
  {
    icon: ShieldCheckIcon,
    title: "SUST only",
    text: "Verified @sust.edu and @student.sust.edu emails. No outsiders, no catfish from Dhaka.",
  },
  {
    icon: HeartHandshakeIcon,
    title: "Shoot your shot",
    text: "Double-tap someone. They only learn it was you if they shoot back. Zero awkward hallway moments.",
  },
  {
    icon: SparklesIcon,
    title: "Find your best match",
    text: "Our Cupid reads what you want and who they are, both ways. Science, but make it romantic.",
  },
  {
    icon: MessageCircleHeartIcon,
    title: "Real-time chat",
    text: "Chat opens when it's mutual. Icebreakers included, because 'hi' is not a personality.",
  },
];

export default function Home() {
  return (
    <div className="bg-love">
      <section className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 md:grid-cols-2 md:py-24">
        <FloatingHearts />
        <FadeIn className="relative space-y-6">
          <Badge variant="secondary" className="rounded-full">
            Made at SUST · for SUST 💘
          </Badge>
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">
            Your campus crush is <span className="text-gradient-love">one double-tap</span> away.
          </h1>
          <p className="max-w-prose text-lg text-muted-foreground">
            OnlyYou is the dating app only for Shahjalal University. Long term, casual or a blind date at
            Golchattar: pick your vibe, fill your rizz ring, and let Cupid do the maths.
          </p>
          <div className="flex flex-wrap gap-3">
            <span className={buttonVariants({ size: "lg" })} aria-disabled>
              Sign up opens in C2 ✨
            </span>
            <Link href="/status" className={buttonVariants({ size: "lg", variant: "outline" })}>
              Check system status
            </Link>
          </div>
        </FadeIn>
        <FadeIn delay={0.15} className="relative flex justify-center">
          <Card className="w-full max-w-sm">
            <CardHeader>
              <CardTitle>Your profile ring</CardTitle>
              <CardDescription>Tap an arc to see what is missing.</CardDescription>
            </CardHeader>
            <CardContent>
              <RingDemo />
            </CardContent>
          </Card>
        </FadeIn>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24">
        <Stagger className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <StaggerItem key={f.title}>
              <Card className="h-full transition-shadow hover:shadow-lg hover:shadow-primary/10">
                <CardHeader>
                  <f.icon className="size-6 text-primary" />
                  <CardTitle className="pt-2">{f.title}</CardTitle>
                  <CardDescription>{f.text}</CardDescription>
                </CardHeader>
              </Card>
            </StaggerItem>
          ))}
        </Stagger>
      </section>
    </div>
  );
}
