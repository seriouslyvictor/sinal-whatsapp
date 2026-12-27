/**
 * What the demo knows: the Modelos, Envios, Não enviar para list and Número de
 * envio of one visitor. It lives in that visitor's browser tab and nowhere else.
 */
import { DEMO_ENVIOS, DEMO_NAMES, FIRST_DEMO_PHONE, type DemoEnvioPlan } from "@/lib/demo-envios";
import { DEMO_BLOCKED_PHONE, DEMO_SENDER_PHONE } from "@/lib/demo/phones";
import { RECIPIENT_WITHOUT_WHATSAPP } from "@/lib/message-sender";
import { fillCampos } from "@/lib/prepare-send";
import type { TemplateVariable } from "@/lib/template-rules";
import { DEMO_TEMPLATES } from "@/lib/template-seed";
import { DEFAULT_TEMPLATE_TOPIC, type TemplateTopic } from "@/lib/template-topics";
import type { CampaignStatusType } from "@/types/campaign";
import type { RecipientStatus } from "@/types/envio-tracking";
import type { ConnectionChallenge } from "@/types/sender-number";

/** Times are epoch milliseconds, so the state survives JSON. */
export type DemoMessage = {
  id: string;
  phone: string;
  name: string | null;
  values: Record<string, string>;
  text: string;
  status: RecipientStatus;
  sentAt: number | null;
  /** Sent by the simulation, so its receipts still have to arrive. */
  live: boolean;
  errorMessage: string | null;
  skipReason: string | null;
  recipientUnreachable: boolean;
};

export type DemoEnvio = {
  id: string;
  name: string;
  status: CampaignStatusType;
  templateId: string;
  sharedValues: Record<string, string> | null;
  preparedByAssistant: boolean;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  completedAt: number | null;
  /** When the simulation sends the next message; null while the Envio is not sending. */
  nextSendAt: number | null;
  messages: DemoMessage[];
};

export type DemoTemplate = {
  id: string;
  name: string;
  body: string;
  variables: TemplateVariable[];
  topic: TemplateTopic;
  /** A data: URL; null without an image. */
  image: string | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
};

export type DemoBlocked = {
  id: string;
  phone: string;
  source: "OPT_OUT_BUTTON" | "OPT_OUT_KEYWORD" | "MANUAL";
  reason: string | null;
  addedAt: number;
};

export type DemoSender = {
  phone: string | null;
  generation: number;
  challenge: ConnectionChallenge | null;
  /** When the simulated phone answers the pairing; null when none is under way. */
  connectsAt: number | null;
  about: string | null;
  /** A data: URL; null without a picture. */
  picture: string | null;
};

export type DemoState = {
  envios: DemoEnvio[];
  templates: DemoTemplate[];
  blocklist: DemoBlocked[];
  sender: DemoSender;
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const FAILED = "A mensagem não pôde ser enviada. Tente novamente.";

function seedMessages(id: string, plan: DemoEnvioPlan, template: DemoTemplate, startedAt: number | null, firstPhone: number): DemoMessage[] {
  let unreachable = plan.unreachable ?? 0;
  const statuses = Object.entries(plan.plan).flatMap(([status, count]) => Array<RecipientStatus>(count).fill(status as RecipientStatus));
  return statuses.map((status, index) => {
    const name = DEMO_NAMES[index % DEMO_NAMES.length];
    const values = Object.fromEntries(template.variables.map((v) => [v.name, v.name === "nome" ? name : v.example]));
    const sent = status === "SENT" || status === "DELIVERED" || status === "READ";
    const noWhatsApp = status === "FAILED" && unreachable-- > 0;
    return {
      id: `${id}-m${index}`,
      phone: String(firstPhone + index),
      name,
      values,
      text: fillCampos(template.body, values),
      status,
      sentAt: sent && startedAt !== null ? startedAt + index * 15_000 : null,
      live: false,
      errorMessage: status === "FAILED" ? (noWhatsApp ? RECIPIENT_WITHOUT_WHATSAPP : FAILED) : null,
      skipReason: status === "SKIPPED" ? "BLOCKLISTED" : null,
      recipientUnreachable: noWhatsApp,
    };
  });
}

/** The state a visitor opens the demo with. */
export function seedDemoState(now: number): DemoState {
  const templates = DEMO_TEMPLATES.map<DemoTemplate>((draft, index) => ({
    id: `modelo-${index + 1}`,
    name: draft.name,
    body: draft.body,
    variables: draft.variables,
    topic: draft.topic ?? DEFAULT_TEMPLATE_TOPIC,
    image: null,
    archived: false,
    createdAt: now - 20 * DAY,
    updatedAt: now - 20 * DAY,
  }));

  let firstPhone = FIRST_DEMO_PHONE;
  const envios = DEMO_ENVIOS.map<DemoEnvio>((plan, index) => {
    const template = templates.find((t) => t.name === plan.template);
    if (!template) throw new Error(`Modelo ${plan.template} not found`);
    const id = `envio-${index + 1}`;
    const createdAt = now - plan.createdAgo * MINUTE;
    const startedAt = plan.ranFor === undefined ? null : createdAt + MINUTE;
    const ended = plan.status === "COMPLETED" || plan.status === "CANCELLED" || plan.status === "FAILED";
    const completedAt = ended && startedAt !== null ? startedAt + (plan.ranFor ?? 0) * MINUTE : null;
    const messages = seedMessages(id, plan, template, startedAt, firstPhone);
    firstPhone += messages.length;
    return {
      id,
      name: plan.name,
      status: plan.status,
      templateId: template.id,
      sharedValues: null,
      preparedByAssistant: plan.preparedByAssistant ?? false,
      createdAt,
      updatedAt: completedAt ?? createdAt,
      startedAt,
      completedAt,
      nextSendAt: plan.status === "RUNNING" ? now : null,
      messages,
    };
  });

  return {
    envios,
    templates,
    blocklist: [
      { id: "bloqueio-1", phone: DEMO_BLOCKED_PHONE, source: "OPT_OUT_KEYWORD", reason: null, addedAt: now - 3 * DAY },
      { id: "bloqueio-2", phone: "5511900001903", source: "MANUAL", reason: "Mudou de cidade", addedAt: now - 6 * DAY },
      { id: "bloqueio-3", phone: "5511900001904", source: "OPT_OUT_KEYWORD", reason: null, addedAt: now - 11 * DAY },
    ],
    sender: {
      phone: DEMO_SENDER_PHONE,
      generation: 0,
      challenge: null,
      connectsAt: null,
      about: "Avisos das oficinas. Dados de demonstração.",
      picture: null,
    },
  };
}
