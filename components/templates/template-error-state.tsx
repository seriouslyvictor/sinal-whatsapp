import { CloudOff } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function TemplateErrorState({ message, onRetry }: { message: string; onRetry: () => void }): React.ReactElement {
  return (
    <Alert variant="destructive">
      <CloudOff aria-hidden />
      <AlertTitle>Não foi possível carregar os modelos</AlertTitle>
      <AlertDescription>
        <p>{message}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          Tentar de novo
        </Button>
      </AlertDescription>
    </Alert>
  );
}
