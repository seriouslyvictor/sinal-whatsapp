import { MessageSquarePlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export function TemplateEmptyState({ onCreate }: { onCreate: () => void }): React.ReactElement {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <MessageSquarePlus aria-hidden className="size-8 shrink-0 text-primary" />
        <div className="flex-1">
          <h2 className="text-base font-semibold">Nenhum modelo de mensagem ainda</h2>
          <p className="text-sm text-muted-foreground">Crie o primeiro modelo para poder enviar avisos.</p>
        </div>
        <Button onClick={onCreate}>Novo modelo</Button>
      </CardContent>
    </Card>
  );
}
