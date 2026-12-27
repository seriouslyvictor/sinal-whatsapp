/**
 * Meta WhatsApp webhook payloads. The failed status follows a
 * real one, with every id replaced; the rest are the shapes in Meta's documentation (cited
 * per fixture), with their placeholder ids kept.
 */

const WABA_ID = "102290129340398";
const DOC_PHONE_NUMBER_ID = "106540352242922";

function change(value: Record<string, unknown>, field = "messages") {
  return { object: "whatsapp_business_account", entry: [{ id: WABA_ID, changes: [{ value, field }] }] };
}

const docMetadata = { display_phone_number: "15550783881", phone_number_id: DOC_PHONE_NUMBER_ID };

/** hello_world sent to a Brazilian number from a Meta test number. Every id is made up. */
export const CAPTURED_FAILED_130497 = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "100000000000002",
      changes: [
        {
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "15550100004", phone_number_id: "100000000000001" },
            contacts: [{ wa_id: "5511990000036", user_id: "BR.100000000000010" }],
            statuses: [
              {
                id: "wamid.EXAMPLE0001",
                status: "failed",
                timestamp: "1792635761",
                recipient_id: "5511990000036",
                recipient_logical_id: "100000000000011",
                recipient_user_id: "BR.100000000000010",
                errors: [
                  {
                    code: 130497,
                    title: "Business account is restricted from messaging users in this country.",
                    message: "Business account is restricted from messaging users in this country.",
                    error_data: { details: "Business account is restricted from messaging users in this country." },
                    href: "https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/",
                  },
                ],
                internal_1p_only_data: {
                  webhook_extra_data: "EXAMPLE",
                  account_context: {
                    cs_id: "100000000000009",
                    pma_id: "100000000000009",
                    app_id: "100000000000009",
                    account_context_type: "paid_messaging",
                  },
                },
              },
            ],
          },
          field: "messages",
        },
      ],
    },
  ],
};
export const CAPTURED_FAILED_MESSAGE_ID = "wamid.EXAMPLE0001";
export const CAPTURED_FAILED_PHONE_NUMBER_ID = "100000000000001";

/**
 * "sent" status, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
 * (Examples: a marketing message successfully sent).
 */
export const SENT_STATUS = change({
  messaging_product: "whatsapp",
  metadata: docMetadata,
  statuses: [
    {
      id: "wamid.EXAMPLE0002",
      status: "sent",
      timestamp: "1750030073",
      recipient_id: "16505551234",
      conversation: { id: "72b14d6bd5407799e66f64d1b338e567", expiration_timestamp: "1750116480", origin: { type: "marketing" } },
      pricing: { billable: true, pricing_model: "PMP", type: "regular", category: "marketing" },
    },
  ],
});

/**
 * "delivered" status, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
 * (Outgoing messages: a message delivered to a user's device).
 */
export const DELIVERED_STATUS = change({
  messaging_product: "whatsapp",
  metadata: docMetadata,
  statuses: [
    {
      id: "wamid.EXAMPLE0003",
      status: "delivered",
      timestamp: "1750263773",
      recipient_id: "16505551234",
      conversation: { id: "6ceb9d929c9bdc4f90e967a32f8639b4", origin: { type: "service" } },
      pricing: { billable: true, pricing_model: "CBP", category: "service" },
    },
  ],
});

/**
 * "read" status, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
 * The page's own read example is cut off in the search excerpt, so this is the
 * documented syntax with status "read" and, as the page says for v24.0, no
 * conversation or pricing object.
 */
export const READ_STATUS = change({
  messaging_product: "whatsapp",
  metadata: docMetadata,
  statuses: [
    {
      id: "wamid.EXAMPLE0002",
      status: "read",
      timestamp: "1750030099",
      recipient_id: "16505551234",
    },
  ],
});

/** Incoming text, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages (text message to a business). */
export function incomingText(body: string, from = "16505551234") {
  return change({
    messaging_product: "whatsapp",
    metadata: docMetadata,
    contacts: [{ profile: { name: "Sheena Nelson" }, wa_id: from }],
    messages: [
      { from, id: "wamid.EXAMPLE0004", timestamp: "1749416383", type: "text", text: { body } },
    ],
  });
}

/** Quick-reply template button, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/button */
export function quickReplyButton(payload: string, text: string, from = "16505551234") {
  return change({
    messaging_product: "whatsapp",
    metadata: docMetadata,
    contacts: [{ profile: { name: "Sheena Nelson" }, wa_id: from }],
    messages: [
      {
        context: { from: "15550783881", id: "wamid.EXAMPLE0005" },
        from,
        id: "wamid.EXAMPLE0006",
        timestamp: "1714510003",
        type: "button",
        button: { payload, text },
      },
    ],
  });
}

/** Interactive button reply, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages (interactive reply buttons). */
export function interactiveButtonReply(id: string, title: string, from = "16505551234") {
  return change({
    messaging_product: "whatsapp",
    metadata: docMetadata,
    contacts: [{ profile: { name: "Pablo Morales" }, wa_id: from }],
    messages: [
      {
        context: { from: "15550783881", id: "wamid.EXAMPLE0007" },
        from,
        id: "wamid.EXAMPLE0008",
        timestamp: "1714510003",
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id, title } },
      },
    ],
  });
}

export const DOC_PHONE_NUMBER = DOC_PHONE_NUMBER_ID;

/** A change for a field we don't read (shape: the same envelope with another `field`). */
export const OTHER_FIELD = change({ event: "VERIFIED_ACCOUNT" }, "account_update");
