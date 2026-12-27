import { Pencil, Trash2 } from "lucide-react";
import { cn } from "cn";

import { HoldToConfirm } from "@/components/envio/hold-to-confirm";
import { TemplateBody } from "@/components/envio/template-body";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { topicLabel } from "@/lib/template-topics";
import { templateImageSource } from "@/lib/template-image-view";
import { approvalBadge, excludeConsequence, templateTitle } from "@/lib/template-view";
import type { TemplateSummary } from "@/types/template";

import { TemplateImage } from "./template-image";

const TONE_CLASSES = {
  success: "border-success/40 text-success-ink",
  warning: "border-warning/60 text-warning-ink",
  danger: "border-destructive/40 text-destructive-ink",
} as const;

function ApprovalBadge({ template }: { template: TemplateSummary }): React.ReactElement {
  const badge = approvalBadge(template.approvalStatus, template.approvalSimulated);
  const element = (
    <Badge variant="outline" className={TONE_CLASSES[badge.tone]}>
      {badge.label}
    </Badge>
  );
  if (!badge.simulated) return element;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="cursor-help rounded-full">
          {element}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        Aprovação de teste: enquanto usamos a conexão de teste, os modelos são aprovados na hora,
        sem análise oficial.
      </TooltipContent>
    </Tooltip>
  );
}

export function TemplateCard({
  template,
  highlighted = false,
  onEdit,
  onExclude,
}: {
  template: TemplateSummary;
  /** Picked in the Modelos panel. */
  highlighted?: boolean;
  onEdit: (template: TemplateSummary) => void;
  onExclude: (template: TemplateSummary) => void;
}): React.ReactElement {
  const image = templateImageSource(template);
  return (
    <li id={`modelo-${template.id}`} className="scroll-mt-6">
      <Card size="sm" className={cn("h-full", highlighted && "ring-2 ring-primary")}>
        <CardHeader>
          <CardTitle className="text-base tracking-normal normal-case">
            <h3>{templateTitle(template.name)}</h3>
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <ApprovalBadge template={template} />
            <span>{topicLabel(template.topic)}</span>
            <code>{template.name}</code>
          </div>
        </CardHeader>
        <CardContent className="flex-1 space-y-3">
          {image && <TemplateImage src={image.src} alt={image.alt} className="h-28 w-full" />}
          <TemplateBody body={template.body} preview />
        </CardContent>
        <CardFooter className="gap-1 border-t">
          <Button variant="ghost" size="sm" onClick={() => onEdit(template)}>
            <Pencil aria-hidden />
            Editar
          </Button>
          <HoldToConfirm
            trigger={
              <>
                <Trash2 aria-hidden className="size-3.5" />
                Excluir
              </>
            }
            holdLabel="Segure para excluir"
            doneLabel="Excluído"
            consequence={excludeConsequence(template.name)}
            onConfirm={() => onExclude(template)}
          />
        </CardFooter>
      </Card>
    </li>
  );
}
