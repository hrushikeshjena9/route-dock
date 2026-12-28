import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-base font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-accent text-on-accent hover:bg-[color-mix(in_oklab,var(--accent)_88%,var(--ink))]", outline: "border border-line bg-bg hover:bg-hover", ghost: "text-ink-2 hover:bg-hover hover:text-ink",
        danger: "bg-[light-dark(#ad2f2a,#c0423b)] text-[#ffffff] hover:bg-[#962622]", link: "h-auto! px-0! text-accent underline-offset-2 hover:underline",
      },
      size: { md: "h-9 px-3.5", sm: "h-8 px-2.5 text-sm", icon: "size-8 max-sm:size-9" },
    }, defaultVariants: { variant: "outline", size: "md" },
  },
);
export function Button({ className, variant, size, asChild, busy, children, disabled, ...props }: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean }) {
  const cls = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot.Root className={cls} {...props}>{children}</Slot.Root>;
  return <button type="button" className={cls} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>{busy && <LoaderCircle aria-hidden className="animate-spin" />}{children}</button>;
}
