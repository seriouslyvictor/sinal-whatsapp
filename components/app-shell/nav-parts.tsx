"use client";

// Where the Operator can go: the side navigation and, on a phone, the bar at the bottom.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ban, FileText, House, LayoutDashboard, Send, Smartphone, type LucideIcon } from "lucide-react";
import { cn } from "cn";

import type { NumberState } from "@/components/app-shell/live-state";
import { numberStateDisplay } from "@/lib/status-display";

export const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
export const transition = "transition-colors duration-150";

export type NavItem = { label: string; short: string; href: string; icon: LucideIcon };

export const NAV: NavItem[] = [
  { label: "Início", short: "Início", href: "/", icon: House },
  { label: "Envios", short: "Envios", href: "/campaigns", icon: Send },
  { label: "Modelos", short: "Modelos", href: "/templates", icon: FileText },
  { label: "Não enviar para", short: "Bloqueio", href: "/nao-enviar-para", icon: Ban },
  { label: "Painel", short: "Painel", href: "/painel", icon: LayoutDashboard },
];

export const NUMBER_ITEM: NavItem = {
  label: "Número de envio",
  short: "Número",
  href: "/sender-number",
  icon: Smartphone,
};

export function useIsActive() {
  const pathname = usePathname();
  return (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
}

const NUMBER_DOT: Record<NumberState, string> = {
  connected: "bg-success",
  disconnected: "bg-destructive",
  unknown: "bg-warning",
  checking: "bg-muted-foreground",
};

export const NUMBER_LABEL: Record<NumberState, string> = {
  connected: numberStateDisplay("connected").label,
  disconnected: numberStateDisplay("disconnected").label,
  unknown: numberStateDisplay("unknown").label,
  checking: numberStateDisplay("checking").label,
};

/** One destination: icon over its name. `number` adds the Número de envio's connection as a dot. */
function NavLink({
  item,
  text,
  number,
  className,
  onClick,
}: {
  item: NavItem;
  text: string;
  number?: NumberState;
  className?: string;
  onClick?: () => void;
}) {
  const active = useIsActive()(item.href);
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-label={item.label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "grid justify-items-center gap-1 px-1 py-2 text-center text-xs leading-tight",
        active ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
        transition,
        focusRing,
        className,
      )}
    >
      <span className="relative">
        <item.icon aria-hidden className="size-5" />
        {number && <span aria-hidden className={cn("absolute -top-1 -right-1.5 size-2 rounded-full", NUMBER_DOT[number])} />}
      </span>
      {text}
    </Link>
  );
}

/** Side navigation, from tablet width up. */
export function SideNav({ number, onNavigate }: { number: NumberState; onNavigate: (href: string) => void }) {
  return (
    <nav aria-label="Seções" className="flex flex-1 flex-col gap-1">
      {NAV.map((item) => (
        <NavLink key={item.href} item={item} text={item.label} onClick={() => onNavigate(item.href)} />
      ))}
      <NavLink item={NUMBER_ITEM} text={NUMBER_ITEM.label} number={number} className="mt-auto" />
    </nav>
  );
}

/** Phone navigation. */
export function BottomNav({ number }: { number: NumberState }) {
  return (
    <nav aria-label="Navegação" className="grid shrink-0 grid-cols-6 border-t bg-card md:hidden">
      {[...NAV, NUMBER_ITEM].map((item) => (
        <NavLink
          key={item.href}
          item={item}
          text={item.short}
          number={item === NUMBER_ITEM ? number : undefined}
          className="min-h-14"
        />
      ))}
    </nav>
  );
}
