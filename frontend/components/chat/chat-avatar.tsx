import Image from "next/image";
import type { ChatPerson } from "@/lib/chat";
import { cn } from "@/lib/utils";

/** Round photo with an online dot. Blind dates stay blurred (D-029). */
export function ChatAvatar({
  person,
  online,
  size = 40,
  className,
}: {
  person: ChatPerson;
  online?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cn("relative inline-flex shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <span className="size-full overflow-hidden rounded-full bg-muted ring-1 ring-border">
        {person.photo ? (
          <Image
            src={person.photo}
            alt=""
            width={size}
            height={size}
            unoptimized
            className={cn(
              "size-full object-cover",
              person.photoMode === "blurred" && "scale-110 blur-[5px]",
            )}
          />
        ) : (
          <span className="flex size-full items-center justify-center text-lg">
            🙂
          </span>
        )}
      </span>
      {online && (
        <span
          aria-label="online"
          className="absolute bottom-0 right-0 rounded-full bg-emerald-500 ring-2 ring-background"
          style={{
            width: Math.max(10, size / 4),
            height: Math.max(10, size / 4),
          }}
        />
      )}
    </span>
  );
}
