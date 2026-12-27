/**
 * Template Topics: what a Modelo is about (Assunto), used to group
 * Modelos. Client-safe; the order here is the display order.
 */

export const TEMPLATE_TOPICS = [
  { id: "CADASTRO", label: "Cadastro" },
  { id: "AGENDA", label: "Agenda e horários" },
  { id: "EVENTOS", label: "Eventos" },
  { id: "FINANCEIRO", label: "Financeiro" },
  { id: "DOCUMENTOS", label: "Documentos" },
  { id: "AVISOS_GERAIS", label: "Avisos gerais" },
] as const;

export type TemplateTopic = (typeof TEMPLATE_TOPICS)[number]["id"];

export const DEFAULT_TEMPLATE_TOPIC: TemplateTopic = "AVISOS_GERAIS";

export function isTemplateTopic(value: unknown): value is TemplateTopic {
  return TEMPLATE_TOPICS.some((topic) => topic.id === value);
}

export function topicLabel(topic: TemplateTopic): string {
  return TEMPLATE_TOPICS.find((entry) => entry.id === topic)?.label ?? topic;
}

/** Items grouped by Topic in display order; empty Topics are left out. */
export function groupByTopic<T extends { topic: TemplateTopic }>(
  items: readonly T[],
): { topic: TemplateTopic; label: string; items: T[] }[] {
  return TEMPLATE_TOPICS.map(({ id, label }) => ({
    topic: id,
    label,
    items: items.filter((item) => item.topic === id),
  })).filter((group) => group.items.length > 0);
}
