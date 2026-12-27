import { expect, test, type Page } from "@playwright/test";

// a request no Modelo fits gets a proposed Modelo, which the Operator
// edits and accepts; it is saved through the Modelos screen's path and Novo
// envio opens with it. Real Gemini (GOOGLE_GENERATIVE_AI_API_KEY), real Postgres.
test.skip(!process.env.GOOGLE_GENERATIVE_AI_API_KEY, "needs GOOGLE_GENERATIVE_AI_API_KEY in .env.live");

const REQUEST =
  "Crie um Modelo novo: avisar os alunos que a cerimônia de formatura do curso técnico será dia 12/12 às 20h no Teatro Municipal.";

async function logIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Usuário").fill(process.env.OPERATOR_USERNAME ?? "");
  await page.getByLabel("Senha").fill(process.env.OPERATOR_PASSWORD ?? "");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

async function deleteModelo(page: Page, name: string) {
  const { templates } = (await (await page.request.get("/api/templates")).json()) as {
    templates: { id: string; name: string }[];
  };
  const saved = templates.find((t) => t.name === name);
  if (saved) await page.request.delete(`/api/templates/${saved.id}`);
}

test("the Assistente proposes a new Modelo, the Operator edits and saves it, and Novo envio opens with it", async ({ page }, testInfo) => {
  const name = `formatura_e2e_${Date.now().toString(36)}`;
  await logIn(page);

  try {
    const composer = page.getByLabel("O que você precisa avisar?");
    await composer.fill(REQUEST);
    await composer.press("Enter");

    const card = page.getByRole("region", { name: "Salvar um Modelo de mensagem novo?" });
    await expect(card).toBeVisible({ timeout: 120_000 });
    await card.screenshot({ path: testInfo.outputPath("proposal-card.png") });

    // Nothing is saved before the Operator accepts.
    const proposedName = await card.getByLabel("Nome do modelo").inputValue();
    const before = (await (await page.request.get("/api/templates")).json()) as { templates: { name: string }[] };
    expect(before.templates.map((t) => t.name)).not.toContain(proposedName);

    // Notice facts are Campos with Mesmo valor para todos, not fixed text.
    const texto = await card.getByLabel("Texto da mensagem").inputValue();
    expect(texto).toMatch(/\{\{[a-z0-9_]+\}\}/);
    expect(texto).not.toContain("12/12");
    expect(texto).not.toMatch(/20h/);
    const valores = await card.getByLabel("Mesmo valor para todos").evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    );
    expect(valores.join(" ")).toContain("12/12");

    // An invalid name is caught on the card, as on the Modelos screen.
    await card.getByLabel("Nome do modelo").fill("Formatura Técnico");
    await expect(card.getByText(/O nome do modelo só pode ter letras minúsculas/)).toBeVisible();
    await expect(card.getByRole("button", { name: "Salvar Modelo" })).toBeDisabled();

    await card.getByLabel("Nome do modelo").fill(name);
    await card.getByRole("button", { name: "Salvar Modelo" }).click();

    await expect(page.getByRole("status").filter({ hasText: "salvo e aberto no Novo envio" })).toBeVisible();
    const wizard = page.getByRole("dialog");
    await expect(wizard.getByText(/Novo envio – Passo 2/)).toBeVisible();

    await page.keyboard.press("Escape");
    await page.goto("/templates");
    await expect(page.getByText(name.replace(/_/g, " "), { exact: false }).first()).toBeVisible();
    const after = (await (await page.request.get("/api/templates")).json()) as {
      templates: { name: string; approvalStatus: string; approvalSimulated: boolean }[];
    };
    expect(after.templates.find((t) => t.name === name)).toMatchObject({ approvalStatus: "APPROVED", approvalSimulated: true });
  } finally {
    await deleteModelo(page, name);
  }
});
