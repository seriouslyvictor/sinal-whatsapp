// Class strings shared by the Modelos screens and the Novo envio steps, built on the shadcn button.
import { buttonVariants } from "@/components/ui/button";

export const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** A plain surface for grouped content. */
export const panel = "border bg-card text-card-foreground";

export const primaryButton = buttonVariants({ size: "sm" });
export const secondaryButton = buttonVariants({ size: "sm", variant: "outline" });

export const fieldClass =
  "block min-h-10 w-full border bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60";

export function fieldBorder(invalid: boolean): string {
  return invalid ? "border-destructive" : "border-input";
}
