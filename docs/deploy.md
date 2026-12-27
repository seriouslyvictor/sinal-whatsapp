# Deploy

`docker-compose.yaml` runs the app, the worker, Redis and a one-time migration job. PostgreSQL and Evolution Go are separate services that the app reaches by URL. The file is written for [Coolify](https://coolify.io), which fills in the `SERVICE_*` values. On another platform, set those values yourself. Plain Docker Compose rejects the `exclude_from_hc` key, so remove that line there.

1. Create a PostgreSQL 16 database for Sinal.
2. Create a Docker Compose application from this repository and set its domain on the `app` service, port 3000.
3. Set `DATABASE_URL`, `OPERATOR_PASSWORD` and `MESSAGING_PROVIDER`.
4. Set the provider's variables:
   - **`evolution`**: `EVOLUTION_API_URL` and `EVOLUTION_API_KEY`. Evolution Go must reach the app's public address. The app registers its webhook when the number is paired.
   - **`meta`**: the `META_*` variables. In the Meta app, point the webhook to `https://YOUR-DOMAIN/api/webhooks/meta`, use the same verify token and subscribe to `messages`.
5. To turn the assistant on, set the `ASSISTANT_*` variables and the provider's key.
6. Deploy, sign in and set up the number under **Número de envio**.

[.env.example](../.env.example) explains every variable. A wrong `MESSAGING_PROVIDER` or assistant setting stops the app at start with a message that names it.

Keep in mind:

- **Run one worker.** It paces the sends of the number.
- **Back up PostgreSQL.** It holds names, phones and messages. Redis only holds the queue.
- **There is one shared login.** Put the app behind your own access control if that is not enough.
- **You are responsible for the data.** Send only to people who agreed to receive your notices, and follow your privacy law (LGPD in Brazil).
