"use client";

// Ctrl/⌘K: every section, action and live Envio from the keyboard, on cmdk.

import { Command } from "cmdk";
import type { LucideIcon } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type PaletteCommand = {
  id: string;
  group: "Em andamento" | "Ir para" | "Ações";
  title: string;
  detail?: string;
  icon: LucideIcon;
  run: () => void;
};

const GROUPS: PaletteCommand["group"][] = ["Em andamento", "Ações", "Ir para"];

export function CommandPalette({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: PaletteCommand[];
}) {
  function choose(command: PaletteCommand): void {
    onOpenChange(false);
    command.run();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="gap-0 p-0 sm:max-w-lg">
        <DialogTitle className="sr-only">Buscar ou executar um comando</DialogTitle>
        <DialogDescription className="sr-only">
          Digite para filtrar, use as setas para escolher e Enter para abrir.
        </DialogDescription>
        <Command label="Comandos">
          <Command.Input
            placeholder="O que você procura?"
            className="w-full border-b bg-transparent p-4 text-base outline-none placeholder:text-muted-foreground"
          />
          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="p-6 text-center text-sm text-muted-foreground">
              Nada encontrado. Tente o nome de uma seção ou de um envio.
            </Command.Empty>
            {GROUPS.map((group) => {
              const members = commands.filter((command) => command.group === group);
              if (members.length === 0) return null;
              return (
                <Command.Group
                  key={group}
                  heading={group}
                  className="[&_[cmdk-group-heading]]:p-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-primary"
                >
                  {members.map((command) => (
                    <Command.Item
                      key={command.id}
                      value={command.id}
                      keywords={[command.title, command.detail ?? "", group]}
                      onSelect={() => choose(command)}
                      className="flex min-h-11 cursor-pointer items-center gap-3 px-2 text-sm data-[selected=true]:bg-primary data-[selected=true]:text-primary-foreground"
                    >
                      <command.icon aria-hidden className="size-4" />
                      <span className="flex-1 truncate">{command.title}</span>
                      {command.detail && <span className="truncate text-xs opacity-75">{command.detail}</span>}
                    </Command.Item>
                  ))}
                </Command.Group>
              );
            })}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
