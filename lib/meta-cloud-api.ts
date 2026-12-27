/**
 * Meta WhatsApp Cloud API client (Graph API), server-only: it carries the
 * access token. Response and error shapes were captured from the live API on
 * 2026-10-21 (lib/meta-cloud-api.test.ts holds them).
 */

/** Pinned so a Graph API release never changes behaviour under us; the dashboard's examples use it. */
export const GRAPH_API_VERSION = "v25.0";

const GRAPH_API_URL = "https://graph.facebook.com";

type Fetch = typeof globalThis.fetch;

export type MetaCloudAPIConfig = {
  readonly accessToken: string;
  /** The Número de envio's phone number ID (WhatsApp Manager › API setup). */
  readonly phoneNumberId: string;
  /** The WhatsApp Business Account that owns the Templates; only Template Approval needs it. */
  readonly businessAccountId?: string;
  readonly baseUrl?: string;
};

/** A body parameter of a Template sent with `parameter_format: NAMED`. */
export type NamedTemplateParameter = { readonly name: string; readonly text: string };

export type TemplateMessage = {
  readonly name: string;
  /** Meta's language code, e.g. `pt_BR`. */
  readonly language: string;
  readonly parameters: readonly NamedTemplateParameter[];
};

/** `status` is `CONNECTED` once the number is registered and can send; `phone` is digits only. */
export type MetaPhoneNumber = { readonly status: string | null; readonly phone: string | null; readonly name: string | null };

/** Graph API's error envelope: `{ error: { message, code, error_subcode?, error_data?: { details } } }`. */
export class MetaGraphError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: number | null,
    readonly details: string | null,
    message: string,
  ) {
    super(message);
    this.name = "MetaGraphError";
  }
}

type GraphErrorBody = {
  error?: { message?: unknown; code?: unknown; error_data?: { details?: unknown } };
};

type SendResponse = { messages?: { id?: unknown }[] };

async function graphError(response: Response): Promise<MetaGraphError> {
  const text = await response.text();
  let body: GraphErrorBody = {};
  try {
    body = JSON.parse(text) as GraphErrorBody;
  } catch {
    // Not Graph's envelope (a proxy page, say): keep the raw text as the message.
  }
  const error = body.error;
  const code = typeof error?.code === "number" ? error.code : null;
  const details = typeof error?.error_data?.details === "string" ? error.error_data.details : null;
  const message = typeof error?.message === "string" ? error.message : text || `HTTP ${response.status}`;
  return new MetaGraphError(response.status, code, details, message);
}

export class MetaCloudAPI {
  private readonly accessToken: string;
  readonly phoneNumberId: string;
  private readonly businessAccountId: string | undefined;
  private readonly baseUrl: string;
  private readonly fetch: Fetch;

  constructor(config: MetaCloudAPIConfig, fetchImpl: Fetch = globalThis.fetch) {
    if (!config.accessToken || !config.phoneNumberId) {
      throw new Error("Meta Cloud API configuration missing. Set META_ACCESS_TOKEN and META_PHONE_NUMBER_ID.");
    }
    this.accessToken = config.accessToken;
    this.phoneNumberId = config.phoneNumberId;
    this.businessAccountId = config.businessAccountId;
    this.baseUrl = `${(config.baseUrl ?? GRAPH_API_URL).replace(/\/+$/, "")}/${GRAPH_API_VERSION}`;
    this.fetch = fetchImpl;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetch(`${this.baseUrl}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) throw await graphError(response);
    return (await response.json()) as T;
  }

  private async sendMessage(payload: Record<string, unknown>): Promise<string> {
    const response = await this.request<SendResponse>(`/${this.phoneNumberId}/messages`, {
      method: "POST",
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
    });
    const id = response.messages?.[0]?.id;
    if (typeof id !== "string" || !id) throw new Error("Meta send response did not include messages[0].id");
    return id;
  }

  /** Sends an approved Template; resolves with Meta's message ID (`wamid.…`). */
  async sendTemplate(to: string, template: TemplateMessage): Promise<string> {
    return this.sendMessage({
      to,
      type: "template",
      template: {
        name: template.name,
        language: { code: template.language },
        ...(template.parameters.length > 0
          ? {
              components: [
                {
                  type: "body",
                  parameters: template.parameters.map(({ name, text }) => ({ type: "text", parameter_name: name, text })),
                },
              ],
            }
          : {}),
      },
    });
  }

  /** Free text: only delivered inside the 24h window a Recipient's own message opens. */
  async sendText(to: string, body: string): Promise<string> {
    return this.sendMessage({ to, type: "text", text: { body } });
  }

  async phoneNumber(): Promise<MetaPhoneNumber> {
    const response = await this.request<Record<string, unknown>>(
      `/${this.phoneNumberId}?fields=status,display_phone_number,verified_name`,
    );
    const text = (key: string) => (typeof response[key] === "string" && response[key] ? response[key] : null);
    return { status: text("status"), phone: text("display_phone_number")?.replace(/\D/g, "") || null, name: text("verified_name") };
  }

  async businessProfile(): Promise<{ about: string | null; pictureUrl: string | null }> {
    const { data } = await this.request<{ data?: { about?: string; profile_picture_url?: string }[] }>(
      `/${this.phoneNumberId}/whatsapp_business_profile?fields=about,profile_picture_url`,
    );
    return { about: data?.[0]?.about ?? null, pictureUrl: data?.[0]?.profile_picture_url ?? null };
  }

  async setAbout(about: string): Promise<void> {
    await this.request(`/${this.phoneNumberId}/whatsapp_business_profile`, {
      method: "POST",
      body: JSON.stringify({ messaging_product: "whatsapp", about }),
    });
  }

  private templatesPath(): string {
    if (!this.businessAccountId) throw new Error("Meta Cloud API configuration missing. Set META_BUSINESS_ACCOUNT_ID.");
    return `/${this.businessAccountId}/message_templates`;
  }

  /** Submits a Template for review. Meta requires an example for each parameter. */
  async createTemplate({ name, language, body, examples }: {
    name: string;
    language: string;
    body: string;
    examples: readonly { name: string; example: string }[];
  }): Promise<void> {
    await this.request(this.templatesPath(), {
      method: "POST",
      body: JSON.stringify({
        name,
        language,
        category: "UTILITY",
        parameter_format: "NAMED",
        components: [
          {
            type: "BODY",
            text: body,
            ...(examples.length > 0
              ? { example: { body_text_named_params: examples.map(({ name, example }) => ({ param_name: name, example })) } }
              : {}),
          },
        ],
      }),
    });
  }

  async listTemplates(language: string): Promise<{ name: string; status: string }[]> {
    type Page = { data?: { name: string; status: string; language: string }[]; paging?: { next?: string; cursors?: { after?: string } } };
    const found: { name: string; status: string }[] = [];
    let after = "";
    do {
      const page: Page = await this.request<Page>(`${this.templatesPath()}?fields=name,status,language&limit=100${after && `&after=${encodeURIComponent(after)}`}`);
      for (const { name, status, language: written } of page.data ?? []) if (written === language) found.push({ name, status });
      after = page.paging?.next ? (page.paging.cursors?.after ?? "") : "";
    } while (after);
    return found;
  }
}

let metaCloudAPI: MetaCloudAPI | null = null;

export function getMetaCloudAPI(): MetaCloudAPI {
  metaCloudAPI ??= new MetaCloudAPI({
    accessToken: process.env.META_ACCESS_TOKEN ?? "",
    phoneNumberId: process.env.META_PHONE_NUMBER_ID ?? "",
    businessAccountId: process.env.META_BUSINESS_ACCOUNT_ID || undefined,
  });
  return metaCloudAPI;
}
