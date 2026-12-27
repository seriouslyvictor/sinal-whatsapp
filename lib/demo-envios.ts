/**
 * The demo Envios: one in every state of the state machine. `pnpm run db:seed`
 * writes them to a development database and the browser demo (lib/demo) opens
 * with them. Client-safe: data only. Every name is made up, and the phones that
 * go with them are fake (5511 9000 0xxxx).
 */
import type { CampaignStatusType } from "@/types/campaign";
import type { RecipientStatus } from "@/types/envio-tracking";

export const FIRST_DEMO_PHONE = 5511900000100;

export const DEMO_NAMES = ["Ana", "Bruno", "Carla", "Diego", "Elisa", "Fábio", "Gabi", "Hugo", "Inês", "João", "Kátia", "Lucas"];

export type DemoPlan = Partial<Record<RecipientStatus, number>>;

export interface DemoEnvioPlan {
  name: string;
  template: string;
  status: CampaignStatusType;
  /** Mensagens by status, in this order; the Envio's counters are derived from it. */
  plan: DemoPlan;
  /** How many of the FAILED Mensagens the provider refused for good (no WhatsApp). */
  unreachable?: number;
  /** Minutes ago the Envio was created. */
  createdAgo: number;
  /** Minutes the run took (started → completed), when it ended. */
  ranFor?: number;
  preparedByAssistant?: boolean;
}

const HOUR = 60;
const DAY = 24 * HOUR;

export const DEMO_ENVIOS: readonly DemoEnvioPlan[] = [
  { name: "Aviso de quinta, turma B", template: "lembrete_horario", status: "DRAFT", plan: { PENDING: 32 }, createdAgo: 20 },
  { name: "Aviso preparado pelo Assistente", template: "mudanca_horario", status: "DRAFT", plan: { PENDING: 18 }, createdAgo: 2 * HOUR, preparedByAssistant: true },
  { name: "Mudança de horário, turma de cerâmica", template: "mudanca_horario", status: "PENDING", plan: { QUEUED: 24 }, createdAgo: 3 },
  { name: "Lembrete de fotografia, turma A", template: "lembrete_horario", status: "RUNNING", plan: { DELIVERED: 9, READ: 4, SENT: 6, QUEUED: 1, PENDING: 20 }, createdAgo: 12, ranFor: 12 },
  { name: "Atualização de cadastro, 2º semestre", template: "atualizacao_cadastro", status: "PAUSED", plan: { DELIVERED: 8, READ: 2, SENT: 2, PENDING: 18 }, createdAgo: 50, ranFor: 35 },
  { name: "Lembrete de aquarela, turma C", template: "lembrete_horario", status: "COMPLETED", plan: { DELIVERED: 24, READ: 8 }, createdAgo: 1 * DAY, ranFor: 14 },
  { name: "Mudança de horário, turma D", template: "mudanca_horario", status: "COMPLETED", plan: { DELIVERED: 21, READ: 5, SENT: 1, FAILED: 3, SKIPPED: 2 }, unreachable: 1, createdAgo: 2 * DAY, ranFor: 16 },
  { name: "Reposição da oficina de sábado", template: "lembrete_horario", status: "CANCELLED", plan: { DELIVERED: 5, READ: 1, SENT: 3, PENDING: 19 }, createdAgo: 3 * DAY, ranFor: 9 },
  { name: "Aviso de cadastro, lista antiga", template: "atualizacao_cadastro", status: "FAILED", plan: { DELIVERED: 3, FAILED: 4, PENDING: 17 }, createdAgo: 4 * DAY, ranFor: 6 },
  { name: "Aviso com todos os números sem WhatsApp", template: "lembrete_horario", status: "FAILED", plan: { FAILED: 12 }, unreachable: 12, createdAgo: 5 * DAY, ranFor: 3 },
  {
    name: "Comunicado de abertura das oficinas de verão para as turmas da noite de fotografia e cerâmica",
    template: "mudanca_horario",
    status: "COMPLETED",
    plan: { DELIVERED: 14, READ: 3 },
    createdAgo: 9 * DAY,
    ranFor: 8,
  },
];
