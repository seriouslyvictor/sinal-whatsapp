import * as ExcelJS from "exceljs";
import { expect, test, type Page, type Request } from "@playwright/test";

// the Operator attaches a Planilha with odd headers in the chat. The
// existing matcher finds the phone column, the real Gemini fills the Campos
// it left, the table shows the Destinatários as read, the Operator fixes a
// cell and corrects a column in the chat, and Novo envio opens on Confira.
// Real Gemini (test key in .env.live), real Postgres.
test.skip(!process.env.GOOGLE_GENERATIVE_AI_API_KEY, "needs GOOGLE_GENERATIVE_AI_API_KEY in .env.live");

async function logIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Usuário").fill(process.env.OPERATOR_USERNAME ?? "");
  await page.getByLabel("Senha").fill(process.env.OPERATOR_PASSWORD ?? "");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/** A made-up class list: odd headers no Campo name matches, and one phone without DDD. */
async function planilha(): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Turma");
  sheet.addRow(["Mãe ou pai", "Zap", "Série/Turma", "Turma (2025)"]);
  sheet.addRow(["Ana Souza", "(11) 98765-0101", "3º A", "2º A"]);
  sheet.addRow(["Bruno Lima", "98760-0202", "3º A", "2º A"]);
  sheet.addRow(["Carla Dias", "(11) 98765-0303", "3º A", "2º B"]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

type AssistantBody = { planilha?: { sampleRows: string[][]; headers: string[] } };

test("a Planilha attached in the chat is matched, edited in a table and opens on Confira", async ({ page }, testInfo) => {
  const name = `reuniao_turma_e2e_${Date.now().toString(36)}`;
  await logIn(page);
  const created = await page.request.post("/api/templates", {
    data: {
      name,
      body: "Olá, {{responsavel}}! A reunião da turma {{turma}} será em {{data}}.",
      variables: [
        { name: "responsavel", example: "Maria" },
        { name: "turma", example: "3º A" },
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
    await composer.fill(`Avisar os responsáveis que a reunião da turma é dia 15/12. Use o Modelo ${name}.`);
    await composer.press("Enter");
    await expect(page.getByRole("region", { name: /Modelo sugerido/ })).toBeVisible({ timeout: 120_000 });

    await page.getByLabel("Planilha a anexar").setInputFiles({
      name: "turma-e2e.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: await planilha(),
    });

    // The gap-filling turn: headers and masked sample rows only, never a real phone.
    const card = page.getByRole("region", { name: "Planilha: turma-e2e.xlsx" });
    await expect(card).toBeVisible({ timeout: 120_000 });
    await expect(card.getByLabel("Campo responsavel")).toHaveText("Mãe ou pai", { timeout: 120_000 });
    const attachTurn = sent.at(-1)!;
    expect(attachTurn.planilha?.headers).toEqual(["Mãe ou pai", "Zap", "Série/Turma", "Turma (2025)"]);
    expect(attachTurn.planilha?.sampleRows.length).toBeLessThanOrEqual(3);
    expect(JSON.stringify(attachTurn)).not.toContain("98765-0101");
    expect(JSON.stringify(sent.map((body) => (body as { messages?: unknown }).messages))).not.toContain("Bruno");
    await expect(card.getByLabel("Coluna do telefone")).toHaveText("Zap");

    // The Operator fixes the phone without DDD in the table.
    await card.getByLabel("Zap, linha 2").fill("(21) 98760-0202");

    // A chat correction: another set_column_matching, and the table is shown again after it.
    await composer.fill("O Campo turma é a coluna Turma (2025).");
    await composer.press("Enter");
    await expect(card.getByLabel("Campo turma")).toHaveText("Turma (2025)", { timeout: 120_000 });
    const correctionTurn = sent.at(-1)!;
    expect(correctionTurn.planilha?.sampleRows).toEqual([]);
    // The edited cell survived the model's matching.
    await expect(card.getByLabel("Zap, linha 2")).toHaveValue("(21) 98760-0202");
    await card.screenshot({ path: testInfo.outputPath("planilha-card.png") });

    await card.getByRole("button", { name: "Abrir no Confira" }).click();
    const wizard = page.getByRole("dialog");
    await expect(wizard.getByText(/Novo envio – Passo 3/)).toBeVisible();
    await expect(wizard.getByText("Olá, Ana Souza! A reunião da turma 2º A será em 15/12.")).toBeVisible({ timeout: 30_000 });
    await wizard.screenshot({ path: testInfo.outputPath("confira.png") });
  } finally {
    await page.request.delete(`/api/templates/${template.id}`);
  }
});
