# Working on Sinal

For contributors and coding agents. [README.md](README.md) says how to run it and [docs/architecture.md](docs/architecture.md) explains the design.

## Rules

- **Keys stay on the server.** Browser code calls `/api` routes. Never give a secret a `NEXT_PUBLIC_` name.
- **Send through `MessageSender`.** Only the provider adapters call Evolution Go or Meta.
- **The assistant never sends.** Its tools stay read-only and the server checks every answer.
- **Use the shared rules.** Phones go through `lib/phone-validator.ts`, message text through `lib/prepare-send.ts` and the database through `getPrisma()`.
- **One word per thing on screen.** The interface is in pt-BR and follows [CONTEXT.md](CONTEXT.md).
- **Keep the demo working.** When an `/api` route changes shape, change `lib/demo/backend.ts` too.
- **Prompt data goes through `dataBlock`** (`lib/prompt-data-block.ts`), which escapes it.
- **No personal data in the repository.** Use made-up names and phones such as `5511900001001`, also in tests.

## Tests

Tests sit beside the code: `*.test.ts` needs no service, and `*.integration.test.ts` uses a real PostgreSQL and Redis. Test against the real thing where CI can run it, and fake only outside services.

```bash
pnpm run lint
pnpm run typecheck
pnpm run test:run
pnpm run test:integration   # DATABASE_URL (sinal_test) and REDIS_URL in .env.test
pnpm run test:e2e:demo      # the demo in a real browser; needs no service
```

`test:assistant:contract` and `test:assistant:evals` call the real AI provider and cost money, so run them only when asked.
