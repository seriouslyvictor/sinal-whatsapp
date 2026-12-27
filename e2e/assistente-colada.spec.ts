import { expect, test, type Page, type Request } from "@playwright/test";

// the Operator pastes a list of Destinatários in the chat. The existing
// parser reads the plain line, the real Gemini reads the others, the table
// shows them with the model's rows marked and the unread line listed, the
// Operator fixes a cell, and Novo envio opens on Confira.
// Real Gemini (test key in .env.live), real Postgres.
test.skip(!process.env.GOOGLE_GENERATIVE_AI_API_KEY, "needs GOOGLE_GENERATIVE_AI_API_KEY in .env.live");

async function logIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Usuário").fill(process.env.OPERATOR_USERNAME ?? "");
  await page.getByLabel("Senha").fill(process.env.OPERATOR_PASSWORD ?? "");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/** A made-up list: one plain line, two people on one line, and a note. */
const LISTA = ["Ana Souza 11 98765-0101", "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678", "ligar depois das 18h"].join("\n");

type AssistantBody = { colada?: { linhas: string[] } };

test("a pasted list becomes a table, marked where the Assistente read it, and opens on Confira", async ({ page }, testInfo) => {
  const name = `reuniao_lista_e2e_${Date.now().toString(36)}`;
  await logIn(page);
  const created = await page.request.post("/api/templates", {
    data: {
      name,
      body: "Olá, {{nome}}! A reunião será em {{data}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data", example: "15/12" },
      ],
      topic: "EVENTOS",
    },
  });
  expect(created.status()).toBe(201);
  const { template } = (await created.json()) as { template: { id: string } };

  const sent: AssistantBody[] = [];
  page.on("request", (request: Request) => {
    if (request.url().endsWith("/api/assistant") && request.method() === "POST") {
      sent.push(request.postDataJSON() as AssistantBody);
    }
  });

  try {
    await page.reload();
    const composer = page.getByLabel("O que você precisa avisar?");
    await composer.fill(`Avisar que a reunião é dia 15/12. Use o Modelo ${name}.`);
    await composer.press("Enter");
    await expect(page.getByRole("region", { name: /Modelo sugerido/ })).toBeVisible({ timeout: 120_000 });

    await page.getByRole("button", { name: "Colar a lista de Destinatários" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Lista").fill(LISTA);
    await dialog.getByRole("button", { name: "Ler a lista" }).click();

    const card = page.getByRole("region", { name: "Planilha: Lista colada" });
    await expect(card.getByLabel("Nome, linha 3")).toBeVisible({ timeout: 120_000 });
    await expect(card.getByRole("list", { name: "Linhas não lidas" })).toContainText("ligar depois das 18h");
    // Only the lines the parser could not read went to the model.
    expect(sent.at(-1)?.colada?.linhas).not.toContain("Ana Souza 11 98765-0101");
    expect(JSON.stringify(sent)).not.toContain("98765-0101");

    await card.getByLabel("Nome, linha 1").fill("Ana S. Souza");
    // The rows the Assistente read are checked before Confira.
    await expect(card.getByRole("button", { name: "Abrir no Confira" })).toBeDisabled();
    await card.getByRole("checkbox", { name: /Conferi as 2 linhas em destaque/ }).check();
    await card.screenshot({ path: testInfo.outputPath("colada-card.png") });

    await card.getByRole("button", { name: "Abrir no Confira" }).click();
    const wizard = page.getByRole("dialog");
    await expect(wizard.getByText(/Novo envio – Passo 3/)).toBeVisible();
    await expect(wizard.getByText("Olá, Ana S. Souza! A reunião será em 15/12.")).toBeVisible({ timeout: 30_000 });
  } finally {
    await page.request.delete(`/api/templates/${template.id}`);
  }
});
