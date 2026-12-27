import { expect, test, type Page } from "@playwright/test";

/** Fails the test when the demo asks a server for data, or logs an error. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.includes("/api/") || (url.protocol !== "data:" && url.protocol !== "blob:" && url.hostname !== new URL(process.env.DEMO_URL ?? "http://localhost").hostname)) {
      problems.push(`request: ${request.method()} ${request.url()}`);
    }
  });
  page.on("console", (message) => message.type() === "error" && problems.push(`console: ${message.text()}`));
  page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
  return problems;
}

/** Presses the button that must be held to confirm. */
async function hold(page: Page, name: RegExp) {
  const button = page.getByRole("button", { name });
  await button.hover();
  await page.mouse.down();
  await page.waitForTimeout(2_500);
  await page.mouse.up();
}

test("a visitor asks the Assistente, uses the sample Planilha and watches the send", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/sinal");
  await expect(page.getByText("nenhuma mensagem é enviada")).toBeVisible();
  await page.getByRole("button", { name: "Avisar que o atendimento de amanhã muda para as 20h" }).click();
  await page.getByRole("button", { name: "Planilha de exemplo" }).click();
  await page.getByRole("button", { name: "Abrir no Confira" }).click();
  await expect(page.getByText("10 prontos, 4 com problema")).toBeVisible();
  await page.getByRole("button", { name: "Enviar para 10 Destinatários" }).click();
  await hold(page, /Segure para enviar/);
  await expect(page).toHaveURL(/\/sinal\/campaigns\/envio-/);
  // Ten messages at one every 2.5 seconds.
  await expect(page.getByText(/Conclu[ií]d/).first()).toBeVisible({ timeout: 45_000 });
  await page.reload();
  await expect(page.getByText("Ana Prado").first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("the Assistente proposes a new Modelo and the visitor saves it", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/sinal");
  await page.getByRole("button", { name: "Avisar a equipe que a reunião é dia 15 às 19h" }).click();
  await page.getByRole("button", { name: /Criar|Salvar/ }).first().click();
  await expect(page.getByText("Escolha", { exact: false }).or(page.getByRole("dialog")).first()).toBeVisible();
  await page.goto("/sinal/templates");
  await expect(page.getByText(/Convite reuni/i).first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("every screen opens with the demo's data", async ({ page }) => {
  const problems = watch(page);
  for (const [path, text] of [
    ["campaigns", "Lembrete de aquarela, turma C"],
    ["templates", "Olá"],
    ["nao-enviar-para", "Mudou de cidade"],
    ["painel", "Entregues"],
    ["sender-number", "Risco de banimento"],
    ["login", "O que vamos enviar hoje?"],
  ]) {
    await page.goto(`/sinal/${path}`);
    await expect(page.getByText(text).first()).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test("the demo answers no API request itself", async ({ request }) => {
  expect((await request.get("/sinal/api/campaigns")).status()).toBe(404);
  expect((await request.post("/sinal/api/assistant", { data: {} })).status()).toBe(404);
});
