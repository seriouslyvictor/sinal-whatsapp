/**
 * A fake of Meta's Graph API edge for the WhatsApp Cloud API. Every response
 * body below was captured from the live API (v25.0) on 2026-10-21 against the
 * Sinal app's test number; only IDs and timestamps vary in real traffic.
 */

export const CAPTURED = {
  /** POST /{phone-number-id}/messages, accepted. */
  sendAccepted: (wamid: string) => ({
    messaging_product: "whatsapp",
    contacts: [{ input: "5511990000036", wa_id: "5511990000036" }],
    messages: [{ id: wamid, message_status: "accepted" }],
  }),
  /** GET /{phone-number-id}?fields=status */
  phoneStatus: { status: "CONNECTED", id: "100000000000001", display_phone_number: "+55 11 98765-4300" },
  /** HTTP 404: the Template doesn't exist in that language. */
  templateMissing: {
    error: {
      message: "(#132001) Template name does not exist in the translation",
      code: 132001,
      type: "OAuthException",
      error_data: { messaging_product: "whatsapp", details: "template name (nao_existe_teste) does not exist in pt_BR" },
      fbtrace_id: "EXAMPLE",
    },
  },
  /** HTTP 400: the parameters sent don't match the Template's. */
  parameterMismatch: {
    error: {
      message: "(#132000) Number of parameters does not match the expected number of params",
      code: 132000,
      type: "OAuthException",
      error_data: {
        messaging_product: "whatsapp",
        details: "body: number of localizable_params (1) does not match the expected number of params (0)",
      },
      fbtrace_id: "EXAMPLE",
    },
  },
  /** HTTP 401: invalid or revoked token. */
  authentication: {
    error: { message: "Authentication Error", code: 190, type: "OAuthException", fbtrace_id: "EXAMPLE" },
  },
} as const;

/**
 * Meta's throughput limit. Same envelope as the captured errors; code and
 * message from Meta's error-code reference (not captured: it needs real load).
 */
export const THROUGHPUT_LIMIT = {
  error: {
    message: "(#130429) Rate limit hit",
    code: 130429,
    type: "OAuthException",
    error_data: { messaging_product: "whatsapp", details: "Cloud API message throughput has been reached." },
    fbtrace_id: "EXAMPLE",
  },
} as const;

export type GraphRequest = { method: string; path: string; body: Record<string, unknown> | null; authorization: string | null };

type Reply = { status: number; body: unknown };

export function createFakeGraph() {
  const requests: GraphRequest[] = [];
  const queued: Reply[] = [];
  let sequence = 0;
  let phoneReply: Reply = { status: 200, body: CAPTURED.phoneStatus };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const request: GraphRequest = {
      method: init?.method ?? "GET",
      path: url.pathname + url.search,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      authorization: headers.get("Authorization"),
    };
    requests.push(request);
    const reply =
      request.method === "GET"
        ? phoneReply
        : (queued.shift() ?? { status: 200, body: CAPTURED.sendAccepted(`wamid.TEST${++sequence}`) });
    return Response.json(reply.body, { status: reply.status });
  };

  return {
    fetch,
    requests,
    sends: () => requests.filter((request) => request.method === "POST"),
    failNextSend(status: number, body: unknown) {
      queued.push({ status, body });
    },
    setPhoneStatus(status: number, body: unknown) {
      phoneReply = { status, body };
    },
  };
}
