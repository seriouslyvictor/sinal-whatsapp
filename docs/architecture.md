# Architecture

```
Browser ── pages and /api routes (Next.js) ──┬── PostgreSQL
                                             ├── Redis ── worker (BullMQ)
                                             └── WhatsApp provider ── /api/webhooks/*
```

The browser only talks to the app's own `/api` routes. Keys live in server code.

## Sending

A send is called a Campaign in the code and an Envio on screen. [CONTEXT.md](../CONTEXT.md) has the full glossary.

1. **Preparation.** `lib/prepare-send.ts` decides who receives a message and what it says. The review screen shows its output and the same output is stored, so what was reviewed is what goes out.
2. **Control.** `lib/campaign-control.ts` is the only way to start, pause, resume or cancel. It checks the allowed transitions, the sending limits and that the number is connected.
3. **Execution.** The worker takes one job per message: claim it, send it, record it. After each one it schedules the next with a random gap (`lib/campaign-runner.ts`, `lib/campaign-executor.ts`).
4. **Receipts.** The provider reports delivered, read and failed to a webhook. A receipt can arrive before the send has stored the message's id, so it is held and applied when the id is known.

**No message goes twice.** The attempt is recorded before the provider is called. With Evolution Go the app chooses the message id, so a retry repeats the same id. Meta assigns the id itself, so if its answer is lost the message is marked as not confirmed and is never sent again: it may have arrived.

## Messaging providers

The executor only knows `MessageSender` (`lib/message-sender.ts`). Each provider implements it and declares its capabilities: gap, daily maximum, warm-up, buttons and who approves templates. The screens read those capabilities, so they never ask which provider is in use.

- **Evolution Go** (`lib/evolution-*.ts`): 20 to 40 seconds between messages, at most 100 a day, and less in a new number's first two weeks. Templates are approved by the app.
- **Meta Cloud API** (`lib/meta-*.ts`): templates are submitted to Meta when created and their status is read back when they are listed.

To add a provider, implement `MessageSender` and `SenderConnectionAdapter`, translate its webhook into the events in `lib/incoming-events.ts`, and register it in `lib/messaging-provider.ts` and `lib/sender-number-runtime.ts`.

## The assistant

The assistant prepares a send and never sends. All its tools are read-only: offer a template, propose a new one, match spreadsheet columns, read a pasted list. Each answer is a tool call that the server checks, and a refused one goes back to the model to correct. The person accepts each step on screen.

What the model sees:

- The conversation, which is kept only in the browser.
- The list of templates, and the text of one when it asks.
- From a spreadsheet: the headers and three sample rows with phones masked, and only when a column could not be matched by name.
- From a pasted list: only the lines the app's own parser could not read. Those lines include names and phones.

A phone the model returns is only accepted if it is written in the line it came from, so a changed digit cannot send a notice to a stranger. Logs carry counts and outcomes, never the conversation.

`lib/assistant-provider.ts` chooses the provider from the environment.

## Demo mode

`NEXT_PUBLIC_DEMO=1` replaces the API with one that runs in the browser. See [demo.md](demo.md).
