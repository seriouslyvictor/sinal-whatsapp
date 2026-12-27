/**
 * The demo's API: answers what app/api answers, from one visitor's state in the
 * browser. The rules are the app's own (lib/prepare-send.ts, template-rules,
 * campaign-transitions); only storage and sending are simulated. Nothing here
 * calls the network.
 */
import { streamDemoReply } from "@/lib/demo/assistant";
import { demoImages } from "@/lib/demo/images";
import { DEMO_PHONE_WITHOUT_WHATSAPP, DEMO_SENDER_PHONE } from "@/lib/demo/phones";
import { advance, DEMO_PAIRING_MS, messageStats, startSending, unsentCount } from "@/lib/demo/simulation";
import type { DemoEnvio, DemoState, DemoTemplate } from "@/lib/demo/state";
import { toBlocklistRow, toBlocklistRows, isOptOut } from "@/lib/blocklist-view";
import { CAMPAIGN_TRANSITIONS, illegalCampaignTransitionMessage, isLegalCampaignTransition, type CampaignAction } from "@/lib/campaign-transitions";
import { describeConnectionType } from "@/lib/connection-type";
import { NEEDS_ACTION_STATUSES } from "@/lib/envio-list-view";
import { parseCreateEnvioBody, parsePrepareBody } from "@/lib/envio-request";
import { deliveryProgress, ENVIO_PREVIEW_COUNT } from "@/lib/envio-tracking-view";
import { saveBlocker } from "@/lib/envio-wizard-view";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { optOutPreview } from "@/lib/opt-out";
import { validatePhone } from "@/lib/phone-validator";
import { prepareSend } from "@/lib/prepare-send";
import { sharedValuesProblem } from "@/lib/shared-value";
import { readTemplateRequest } from "@/lib/template-request";
import { IMAGE_TOO_LARGE, NAME_TAKEN, validateTemplateDraft, type TemplateDraft } from "@/lib/template-rules";
import { DEFAULT_TEMPLATE_TOPIC } from "@/lib/template-topics";
import type { BlocklistRow, ImportNumbersRequest, IncludeNumberRequest, RemoveNumbersRequest } from "@/types/blocklist";
import type { ContactRow, SendPreparation, SendPreparationInput } from "@/types/envio";
import type { SenderNumberView, SenderProfileResult } from "@/types/sender-number";
import type { TemplateSummary } from "@/types/template";

const PER_ENVIO = 60;
const PER_DAY = EVOLUTION_CAPABILITIES.dailyMaximum ?? 100;
const DAILY_LIMIT = { ceiling: PER_DAY, limit: PER_DAY, warmUp: null };

const TEMPLATE_NOT_FOUND = "Modelo de mensagem não encontrado.";
const TEMPLATE_SENDING = "Um envio com este modelo ainda não terminou. Edite o modelo depois que ele terminar, ou cancele o envio.";
const NUMBER_DISCONNECTED = "O Número de envio está desconectado. Conecte o número antes de enviar.";

export type DemoBackendOptions = {
  state: DemoState;
  /** Called after a request may have changed the state. */
  save?: (state: DemoState) => void;
  now?: () => number;
  /** Pause between the pieces of a scripted reply; tests pass 0. */
  replyDelayMs?: number;
};

const json = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (error: string, status: number) => json({ success: false, error }, status);
const iso = (time: number) => new Date(time).toISOString();
const isoOrNull = (time: number | null) => (time === null ? null : iso(time));

function startOfDay(now: number): number {
  return new Date(now).setHours(0, 0, 0, 0);
}

async function toDataUrl({ bytes, contentType }: NonNullable<TemplateDraft["image"]>): Promise<string> {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return `data:${contentType};base64,${btoa(binary)}`;
}

function templateSummary(template: DemoTemplate): TemplateSummary {
  return {
    id: template.id,
    name: template.name,
    body: template.body,
    variables: template.variables,
    category: "UTILITY",
    topic: template.topic,
    approvalStatus: "APPROVED",
    approvalSimulated: true,
    hasImage: template.image !== null,
    createdAt: iso(template.createdAt),
    updatedAt: iso(template.updatedAt),
  };
}

export function createDemoBackend({ state, save, now = Date.now, replyDelayMs = 35 }: DemoBackendOptions) {
  const newId = (kind: string) => `${kind}-${crypto.randomUUID()}`;
  const findEnvio = (id: string) => state.envios.find((envio) => envio.id === id);
  const activeTemplates = () => state.templates.filter((template) => !template.archived);
  const numberReady = () => state.sender.phone !== null && state.sender.connectsAt === null;

  for (const { id, image } of state.templates) if (image) demoImages.set(id, image);

  function budget() {
    const today = startOfDay(now());
    const sentToday = state.envios.flatMap((envio) => envio.messages).filter((m) => m.sentAt !== null && m.sentAt >= today).length;
    const inFlight = state.envios.filter((envio) => envio.status === "RUNNING").reduce((sum, envio) => sum + unsentCount(envio), 0);
    return { sentToday, inFlight, remainingToday: Math.max(0, PER_DAY - sentToday - inFlight) };
  }

  function envioRow(envio: DemoEnvio) {
    const stats = messageStats(envio);
    const template = state.templates.find((t) => t.id === envio.templateId);
    const delivered = (stats.DELIVERED ?? 0) + (stats.READ ?? 0);
    return {
      id: envio.id,
      name: envio.name,
      status: envio.status,
      totalContacts: envio.messages.length,
      sentCount: (stats.SENT ?? 0) + delivered,
      deliveredCount: delivered,
      readCount: stats.READ ?? 0,
      failedCount: stats.FAILED ?? 0,
      skippedCount: stats.SKIPPED ?? 0,
      sharedValues: envio.sharedValues,
      preparedByAssistant: envio.preparedByAssistant,
      createdAt: iso(envio.createdAt),
      startedAt: isoOrNull(envio.startedAt),
      completedAt: isoOrNull(envio.completedAt),
      template: template ? { id: template.id, name: template.name } : null,
      _count: { messages: envio.messages.length },
      messageStats: stats,
    };
  }

  function listEnvios(query: URLSearchParams): Response {
    const page = Math.max(1, Number(query.get("page")) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.get("limit")) || 20));
    const status = query.get("status");
    const needsAction = (envio: DemoEnvio) => NEEDS_ACTION_STATUSES.includes(envio.status);
    const all = state.envios
      .filter((envio) => !status || envio.status === status)
      .sort((a, b) => Number(needsAction(b)) - Number(needsAction(a)) || b.createdAt - a.createdAt);
    return json({
      success: true,
      data: all.slice((page - 1) * limit, page * limit).map(envioRow),
      pagination: { page, limit, total: all.length, totalPages: Math.ceil(all.length / limit) },
    });
  }

  function envioDetail(envio: DemoEnvio, query: URLSearchParams): Response {
    const page = Math.max(1, Number(query.get("messagePage")) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.get("messageLimit")) || 50));
    const row = envioRow(envio);
    const template = state.templates.find((t) => t.id === envio.templateId);
    const failed = envio.messages.filter((m) => m.status === "FAILED");
    const unreachable = failed.filter((m) => m.recipientUnreachable).length;
    const total = envio.messages.length;
    return json({
      success: true,
      data: {
        ...row,
        template: template
          ? { id: template.id, name: template.name, body: template.body, hasImage: template.image !== null, updatedAt: iso(template.updatedAt) }
          : null,
        failures: envio.status === "FAILED" ? { retryable: failed.length - unreachable, unreachable, unconfirmed: 0 } : null,
        messages: envio.messages
          .slice((page - 1) * limit, page * limit)
          .map(({ id, phone, name, status, errorMessage, skipReason }) => ({ id, phone, name, status, errorMessage, skipReason })),
        previews: envio.messages
          .filter((m) => m.status !== "SKIPPED")
          .slice(0, ENVIO_PREVIEW_COUNT)
          .map(({ id, phone, name, text }) => ({ id, phone, name, text })),
        optOut: optOutPreview(EVOLUTION_CAPABILITIES),
        remainingToday: envio.status === "DRAFT" || envio.status === "FAILED" ? budget().remainingToday : null,
        progress: {
          percent: deliveryProgress({ totalContacts: total, deliveredCount: row.deliveredCount, skippedCount: row.skippedCount }),
          delivered: row.deliveredCount,
          total,
        },
      },
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }

  type Prepared = { ok: true; preparation: SendPreparation } | { ok: false; error: string; status: number };

  function prepare(input: SendPreparationInput): Prepared {
    const refused = sharedValuesProblem(input.sharedValues ?? {});
    if (refused) return { ok: false, error: refused, status: 422 };
    const template = activeTemplates().find((t) => t.id === input.templateId);
    if (!template) return { ok: false, error: "Modelo de mensagem não encontrado", status: 404 };
    return {
      ok: true,
      preparation: prepareSend({
        template,
        rows: input.rows,
        phoneColumn: input.phoneColumn,
        columnMapping: input.columnMapping,
        sharedValues: input.sharedValues,
        blockedPhones: new Set(state.blocklist.map((entry) => entry.phone)),
        withoutWhatsApp: new Set([DEMO_PHONE_WITHOUT_WHATSAPP]),
        sendingCap: { perCampaign: PER_ENVIO, remainingToday: budget().remainingToday },
      }),
    };
  }

  function createEnvio(body: unknown): Response {
    const parsed = parseCreateEnvioBody(body);
    if (!parsed.ok) return refuse(parsed.error, 400);
    const { input } = parsed;
    const prepared = prepare(input);
    if (!prepared.ok) return refuse(prepared.error, prepared.status);
    const { preparation } = prepared;
    const blocker = saveBlocker(preparation);
    if (blocker) return json({ success: false, error: blocker, preparation }, 422);
    if (!numberReady()) return refuse(NUMBER_DISCONNECTED, 409);

    if (input.replacesDraftId) {
      state.envios = state.envios.filter((envio) => envio.id !== input.replacesDraftId || envio.status !== "DRAFT");
    }
    const id = newId("envio");
    const nameOf = (row: ContactRow | undefined) => Object.entries(row ?? {}).find(([header]) => /nome/i.test(header))?.[1]?.trim() || null;
    const shared = Object.entries(input.sharedValues ?? {}).map(([campo, value]) => [campo, value.trim()]);
    const envio: DemoEnvio = {
      id,
      name: input.name.trim(),
      status: "DRAFT",
      templateId: input.templateId,
      sharedValues: shared.length > 0 ? Object.fromEntries(shared) : null,
      preparedByAssistant: input.preparedByAssistant ?? false,
      createdAt: now(),
      updatedAt: now(),
      startedAt: null,
      completedAt: null,
      nextSendAt: null,
      messages: preparation.ready.map((recipient, index) => ({
        id: `${id}-m${index}`,
        phone: recipient.phone,
        name: recipient.values.nome ?? nameOf(input.rows[recipient.rowIndex]),
        values: recipient.values,
        text: recipient.renderedText,
        status: "PENDING",
        sentAt: null,
        live: false,
        errorMessage: null,
        skipReason: null,
        recipientUnreachable: false,
      })),
    };
    state.envios.push(envio);
    return json({ success: true, data: { id, name: envio.name, status: "DRAFT", totalContacts: envio.messages.length }, preparation });
  }

  function control(envio: DemoEnvio, action: CampaignAction): Response {
    const answer = (code: string, error: string, status: number) => json({ success: false, error, code }, status);
    if (!isLegalCampaignTransition(action, envio.status)) {
      return answer("invalid_campaign_state", illegalCampaignTransitionMessage(action, envio.status), 409);
    }
    if (action === "start" || action === "resume") {
      if (!numberReady()) return answer("number_not_ready", NUMBER_DISCONNECTED, 409);
      const retryable = envio.messages.filter((m) => m.status === "FAILED" && !m.recipientUnreachable).length;
      const unsent = unsentCount(envio) + retryable;
      if (unsent === 0) return answer("no_pending_messages", "Campaign has no pending messages", 409);
      if (unsent > budget().remainingToday) return answer("sending_cap_exceeded", "Daily limit reached", 403);
      startSending(envio, now());
    } else {
      envio.status = CAMPAIGN_TRANSITIONS[action].to;
      envio.nextSendAt = null;
      envio.updatedAt = now();
      if (action === "cancel") envio.completedAt = now();
    }
    const { id, name, status, startedAt } = envio;
    return json({ success: true, data: { id, name, status, runId: null, startedAt: isoOrNull(startedAt) }, message: action });
  }

  function confira(envio: DemoEnvio): Response {
    if (envio.status !== "DRAFT") return refuse("Only a Rascunho can go back to Confira", 409);
    const phoneColumn = "Telefone";
    const campos = [...new Set(envio.messages.flatMap((message) => Object.keys(message.values)))];
    return json({
      success: true,
      data: {
        name: envio.name,
        handoff: {
          replacesDraftId: envio.id,
          templateId: envio.templateId,
          sharedValues: {},
          planilha: {
            fileName: envio.name,
            headers: [phoneColumn, ...campos],
            rows: envio.messages.map((message) => ({ [phoneColumn]: message.phone, ...message.values })),
            phoneColumn,
            columnMapping: Object.fromEntries(campos.map((campo) => [campo, campo])),
          },
        },
      },
    });
  }

  async function envios(request: Request, parts: string[], query: URLSearchParams): Promise<Response | null> {
    const [id, action] = parts;
    if (!id) {
      if (request.method === "GET") return listEnvios(query);
      return request.method === "POST" ? createEnvio(await readJson(request)) : null;
    }
    if (id === "prepare" && request.method === "POST") {
      const parsed = parsePrepareBody(await readJson(request));
      if (!parsed.ok) return refuse(parsed.error, 400);
      const prepared = prepare(parsed.input);
      if (!prepared.ok) return refuse(prepared.error, prepared.status);
      return json({
        success: true,
        data: { ...prepared.preparation, optOut: optOutPreview(EVOLUTION_CAPABILITIES), pacing: EVOLUTION_CAPABILITIES.pacing },
      });
    }
    const envio = findEnvio(id);
    if (!envio) return refuse("Campaign not found", 404);
    if (!action) {
      if (request.method === "GET") return envioDetail(envio, query);
      if (request.method !== "DELETE") return null;
      if (["PENDING", "RUNNING", "PAUSED"].includes(envio.status)) return refuse("Cancel or complete the campaign first.", 400);
      state.envios = state.envios.filter((other) => other !== envio);
      return json({ success: true, message: `Campaign "${envio.name}" deleted successfully` });
    }
    if (action === "confira" && request.method === "GET") return confira(envio);
    if (request.method === "POST" && Object.hasOwn(CAMPAIGN_TRANSITIONS, action)) return control(envio, action as CampaignAction);
    return null;
  }

  async function saveTemplate(request: Request, existing: DemoTemplate | null): Promise<Response> {
    const parsed = await readTemplateRequest(request);
    if (parsed.kind === "too_large") return json({ violations: [IMAGE_TOO_LARGE] }, 422);
    if (parsed.kind !== "draft") return json({ error: "Corpo da requisição inválido." }, 400);
    const { draft } = parsed;
    const violations = [...validateTemplateDraft(draft), ...parsed.violations];
    if (activeTemplates().some((t) => t.name === draft.name && t !== existing)) violations.push(NAME_TAKEN);
    if (violations.length > 0) return json({ violations }, 422);

    const image = draft.image ? await toDataUrl(draft.image) : parsed.removeImage ? null : (existing?.image ?? null);
    const fields = { name: draft.name, body: draft.body, variables: draft.variables, topic: draft.topic ?? DEFAULT_TEMPLATE_TOPIC, image, updatedAt: now() };
    const template = existing ? Object.assign(existing, fields) : { id: newId("modelo"), archived: false, createdAt: now(), ...fields };
    if (!existing) state.templates.push(template);
    if (image) demoImages.set(template.id, image);
    else demoImages.delete(template.id);
    return json({ template: templateSummary(template) }, existing ? 200 : 201);
  }

  async function templates(request: Request, id: string | undefined): Promise<Response | null> {
    if (!id) {
      if (request.method === "GET") {
        return json({ templates: activeTemplates().sort((a, b) => a.name.localeCompare(b.name)).map(templateSummary) });
      }
      return request.method === "POST" ? saveTemplate(request, null) : null;
    }
    const template = activeTemplates().find((t) => t.id === id);
    if (!template) return json({ error: TEMPLATE_NOT_FOUND }, 404);
    const uses = state.envios.filter((envio) => envio.templateId === id);
    if (request.method === "PATCH") {
      const sending = uses.some(({ status }) => ["DRAFT", "PENDING", "RUNNING", "PAUSED"].includes(status));
      return sending ? json({ error: TEMPLATE_SENDING }, 409) : saveTemplate(request, template);
    }
    if (request.method !== "DELETE") return null;
    if (uses.length > 0) template.archived = true;
    else state.templates = state.templates.filter((t) => t !== template);
    return json({ outcome: uses.length > 0 ? "archived" : "deleted" });
  }

  function blockedRows(): BlocklistRow[] {
    return toBlocklistRows(state.blocklist.map((entry) => ({ ...entry, addedAt: new Date(entry.addedAt) })));
  }

  function block(phone: string, reason: string | null): BlocklistRow {
    const entry = { id: newId("bloqueio"), phone, source: "MANUAL" as const, reason, addedAt: now() };
    state.blocklist.push(entry);
    return toBlocklistRow({ ...entry, addedAt: new Date(entry.addedAt) });
  }

  async function blocklist(request: Request, action: string | undefined): Promise<Response | null> {
    if (!action && request.method === "GET") return json({ rows: blockedRows() });
    if (request.method !== "POST") return null;
    const body = await readJson(request);
    if (!body) return json({ error: "Corpo da requisição inválido." }, 400);

    if (!action) {
      const { phone, reason } = body as IncludeNumberRequest;
      const checked = validatePhone(phone);
      if (!checked.isValid) return json({ status: "invalid", error: checked.error ?? "Número de telefone inválido." }, 422);
      const existing = state.blocklist.find((entry) => entry.phone === checked.normalized);
      if (existing) return json({ status: "duplicate", row: toBlocklistRow({ ...existing, addedAt: new Date(existing.addedAt) }) });
      return json({ status: "added", row: block(checked.normalized, reason?.trim().slice(0, 255) || null) }, 201);
    }
    if (action === "import") {
      const { phones, dryRun } = body as ImportNumbersRequest;
      const checks = phones.map((entry) => ({ ...entry, check: validatePhone(entry.value) }));
      const distinct = [...new Set(checks.filter(({ check }) => check.isValid).map(({ check }) => check.normalized))];
      const fresh = distinct.filter((phone) => !state.blocklist.some((entry) => entry.phone === phone));
      return json({
        newCount: fresh.length,
        duplicateCount: distinct.length - fresh.length,
        invalid: checks
          .filter(({ check }) => !check.isValid)
          .map(({ rowNumber, value, check }) => ({ rowNumber, value, error: check.error ?? "Número de telefone inválido." })),
        added: dryRun ? [] : fresh.map((phone) => block(phone, null)),
      });
    }
    if (action !== "remove") return null;
    const { ids, justification } = body as RemoveNumbersRequest;
    const entries = state.blocklist.filter((entry) => ids.includes(entry.id));
    const optOutCount = entries.filter((entry) => isOptOut(entry.source)).length;
    if (optOutCount > 0 && !justification?.trim()) {
      const error =
        optOutCount === 1
          ? "Esta pessoa pediu para não receber avisos. Informe por que ela pode voltar a receber."
          : `${optOutCount} pessoas pediram para não receber avisos. Informe por que elas podem voltar a receber.`;
      return json({ code: "justification_required", optOutCount, error }, 422);
    }
    state.blocklist = state.blocklist.filter((entry) => !entries.includes(entry));
    return json({ removed: entries.length, removedIds: entries.map((entry) => entry.id) });
  }

  function senderView(): SenderNumberView {
    const { sender } = state;
    const awaiting = sender.connectsAt !== null;
    return {
      id: "numero-demo",
      state: awaiting ? "awaiting" : sender.phone ? "connected" : "disconnected",
      ready: numberReady(),
      phone: awaiting ? null : sender.phone,
      checkedAt: iso(now()),
      methods: ["qr", "phone_code"],
      generation: sender.generation,
      challenge: sender.challenge,
      retryAt: null,
      failure: null,
    };
  }

  function profileResult(confirmed = true): SenderProfileResult {
    return { profile: { name: "Oficinas Aurora", about: state.sender.about, picture: state.sender.picture }, confirmed, failure: null };
  }

  async function senderNumber(request: Request, parts: string[]): Promise<Response | null> {
    const { sender } = state;
    const [section, detail] = parts;
    if (!section) {
      if (request.method === "GET") return json(senderView());
      if (request.method === "DELETE") {
        Object.assign(sender, { phone: null, challenge: null, connectsAt: null });
        for (const envio of state.envios) if (envio.status === "RUNNING") Object.assign(envio, { status: "PAUSED", nextSendAt: null });
        return json({ view: senderView(), unlinked: true });
      }
      if (request.method !== "POST") return null;
      const body = await readJson(request);
      const expiresAt = iso(now() + 60_000);
      sender.phone = DEMO_SENDER_PHONE;
      sender.generation += 1;
      sender.connectsAt = now() + DEMO_PAIRING_MS;
      sender.challenge =
        body?.method === "phone_code" ? { kind: "phone_code", code: "DEMO-0000", expiresAt } : { kind: "qr", image: DEMO_QR, expiresAt };
      return json(senderView());
    }
    if (section === "connection-type" && request.method === "GET") return json(describeConnectionType(EVOLUTION_CAPABILITIES, DAILY_LIMIT));
    if (section !== "profile") return null;
    if (!detail && request.method === "GET") return json(profileResult());
    if (!detail && request.method === "PATCH") {
      const body = await readJson(request);
      if (typeof body?.value !== "string") return json({ error: "Solicitação inválida." }, 400);
      sender.about = body.value;
      return json(profileResult());
    }
    if (detail === "picture" && request.method === "POST") {
      sender.picture = await toDataUrl({ bytes: new Uint8Array(await request.arrayBuffer()), contentType: "image/jpeg" });
      return json(profileResult());
    }
    return null;
  }

  function liveStatus(): Response {
    const { sentToday, remainingToday } = budget();
    const active = state.envios
      .filter(({ status }) => status === "RUNNING" || status === "PAUSED" || status === "PENDING")
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 3)
      .map(envioRow);
    return json({ envios: active, remainingToday, perDay: PER_DAY, sentToday });
  }

  function dashboardStats(query: URLSearchParams): Response {
    const period = query.get("period") ?? "today";
    const today = startOfDay(now());
    const days = { today: 0, week: 7, month: 30 }[period];
    const since = days === undefined ? 0 : new Date(today).setDate(new Date(today).getDate() - days);
    const messages = state.envios.flatMap((envio) => envio.messages);
    const between = (from: number, to: number) => messages.filter((m) => m.sentAt !== null && m.sentAt >= from && m.sentAt < to);
    const sent = between(since, Infinity);
    const rate = (count: number) => (sent.length === 0 ? 0 : Math.round((count / sent.length) * 100));
    const read = sent.filter((m) => m.status === "READ").length;
    const delivered = sent.filter((m) => m.status === "DELIVERED").length + read;
    const failed = sent.filter((m) => m.status === "FAILED").length;
    const yesterdayTotal = between(new Date(today).setDate(new Date(today).getDate() - 1), today).length;
    const changePercent = yesterdayTotal > 0 ? Math.round(((sent.length - yesterdayTotal) / yesterdayTotal) * 100) : sent.length > 0 ? 100 : 0;
    return json({
      success: true,
      data: {
        period,
        sent: { total: sent.length, label: period === "today" ? "Enviadas hoje" : "Enviadas" },
        delivered: { total: delivered, rate: rate(delivered), label: "Entregues" },
        read: { total: read, rate: rate(read), label: "Lidas" },
        failed: { total: failed, rate: rate(failed), label: "Não entregues" },
        comparison:
          period === "today"
            ? { yesterdayTotal, changePercent, trend: changePercent > 0 ? "up" : changePercent < 0 ? "down" : "neutral" }
            : null,
      },
    });
  }

  async function assistant(request: Request, action: string | undefined): Promise<Response | null> {
    if (!action && request.method === "GET") return json({ available: true });
    if (request.method !== "POST") return null;
    if (action === "outcome") return new Response(null, { status: 204 });
    if (action) return null;
    const body = await readJson(request);
    return streamDemoReply({ body, templates: activeTemplates(), now: new Date(now()), signal: request.signal, delayMs: replyDelayMs });
  }

  async function route(request: Request): Promise<Response | null> {
    const url = new URL(request.url);
    const [resource, ...parts] = url.pathname.split("/api/")[1].split("/").map(decodeURIComponent);
    switch (resource) {
      case "campaigns":
        return envios(request, parts, url.searchParams);
      case "templates":
        return templates(request, parts[0]);
      case "blocklist":
        return blocklist(request, parts[0]);
      case "sender-number":
        return senderNumber(request, parts);
      case "assistant":
        return assistant(request, parts[0]);
      case "live-status":
        return liveStatus();
      case "dashboard":
        return parts[0] === "stats" ? dashboardStats(url.searchParams) : null;
      default:
        return null;
    }
  }

  return async function handle(request: Request): Promise<Response> {
    advance(state, now());
    const response = await route(request);
    save?.(state);
    return response ?? json({ error: "Isto não faz parte da demonstração." }, 404);
  };
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** Drawn to look like a QR code; it encodes nothing, so scanning it does nothing. */
const DEMO_QR = (() => {
  const size = 25;
  const finder = (x: number, y: number) =>
    [[0, 0], [size - 7, 0], [0, size - 7]].map(([fx, fy]) => ({ dx: x - fx, dy: y - fy })).find(({ dx, dy }) => dx >= -1 && dx <= 7 && dy >= -1 && dy <= 7);
  const cells: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const eye = finder(x, y);
      const ring = eye && Math.max(Math.abs(eye.dx - 3), Math.abs(eye.dy - 3));
      const dark = ring !== undefined ? ring === 3 || ring <= 1 : (x * 7 + y * 13 + x * y * 3) % 5 < 2;
      if (dark) cells.push(`M${x + 2} ${y + 2}h1v1h-1z`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h29v29H0z"/><path d="${cells.join("")}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
})();
