import { BlocklistManager } from "@/components/blocklist/blocklist-manager";
import { DemoBlocklist } from "@/components/demo/demo-blocklist";
import { toBlocklistRows } from "@/lib/blocklist-view";
import { IS_DEMO } from "@/lib/demo/config";
import { OPT_OUT_BUTTON, STOP_WORDS } from "@/lib/opt-out";
import { getPrisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export const metadata = { title: "Não enviar para" };

const EMPTY = {
  emptyTitle: "Ninguém na lista",
  emptyMessage: `Inclua um número ou uma planilha, ou espere um Destinatário tocar em “${OPT_OUT_BUTTON.label}” ou responder ${STOP_WORDS[0]}.`,
};

async function StoredBlocklist(): Promise<React.ReactElement> {
  const entries = await getPrisma().blocklist.findMany({
    select: { id: true, phone: true, source: true, reason: true, addedAt: true },
    orderBy: { addedAt: "desc" },
  });
  return <BlocklistManager initialRows={toBlocklistRows(entries)} {...EMPTY} />;
}

export default function NaoEnviarParaPage(): React.ReactElement {

  return (
    <div className="space-y-6 p-4 md:p-0">
      <div>
        <h1 className="text-2xl font-bold text-foreground sm:text-3xl">Não enviar para</h1>
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">
          Estes números ficam de fora de todos os Envios automaticamente: Destinatários que pediram para não receber
          avisos e números incluídos pela equipe. Você pode incluir ou remover números aqui.
        </p>
      </div>

      {IS_DEMO ? <DemoBlocklist {...EMPTY} /> : <StoredBlocklist />}
    </div>
  );
}
