import { describe, expect, it } from "vitest";
import {
  campaignStatusDisplay,
  messageStatusDisplay,
  numberStateDisplay,
} from "@/lib/status-display";

describe("status display", () => {
  it("maps every Campaign status to a mark and the existing label", () => {
    expect(campaignStatusDisplay("DRAFT")).toEqual({ status: "pending", label: "Rascunho" });
    expect(campaignStatusDisplay("RUNNING")).toEqual({ status: "running", label: "Em execução" });
    expect(campaignStatusDisplay("PAUSED")).toEqual({ status: "pending", label: "Pausada" });
    expect(campaignStatusDisplay("COMPLETED").status).toBe("done");
    expect(campaignStatusDisplay("CANCELLED").status).toBe("cancelled");
    expect(campaignStatusDisplay("FAILED")).toEqual({ status: "failed", label: "Falhou" });
    expect(campaignStatusDisplay("PENDING").status).toBe("pending");
  });

  it("maps Message statuses using the tracking labels", () => {
    expect(messageStatusDisplay("QUEUED")).toEqual({ status: "pending", label: "Na fila" });
    expect(messageStatusDisplay("FAILED")).toEqual({ status: "failed", label: "Não entregue" });
    expect(messageStatusDisplay("PENDING").status).toBe("pending");
    expect(messageStatusDisplay("SKIPPED").status).toBe("cancelled");
  });

  it("gives Enviada, Entregue and Lida distinct WhatsApp-style ticks", () => {
    expect(messageStatusDisplay("SENT")).toEqual({ status: "done", label: "Enviada", tick: "sent" });
    expect(messageStatusDisplay("DELIVERED")).toEqual({ status: "done", label: "Entregue", tick: "delivered" });
    expect(messageStatusDisplay("READ")).toEqual({ status: "done", label: "Lida", tick: "read" });
  });

  it("maps Número de envio connection states", () => {
    expect(numberStateDisplay("connected")).toEqual({ status: "done", label: "Conectado" });
    expect(numberStateDisplay("disconnected")).toEqual({ status: "failed", label: "Desconectado" });
    expect(numberStateDisplay("checking").status).toBe("running");
    expect(numberStateDisplay("unknown").status).toBe("pending");
  });
});
