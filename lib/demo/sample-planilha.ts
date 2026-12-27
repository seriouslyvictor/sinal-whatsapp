/**
 * The Planilha a visitor tries the demo with. The people are made up and the
 * phones are fake. It holds one row for each problem Confira explains.
 */
import { DEMO_BLOCKED_PHONE, DEMO_PHONE_WITHOUT_WHATSAPP } from "@/lib/demo/phones";

const HEADERS = ["Nome", "Telefone", "Serviço", "Data", "Horário", "Novo horário", "Prazo"];

const PEOPLE: readonly [name: string, phone: string, service: string, date: string, time: string, newTime: string][] = [
  ["Ana Prado", "11 90000-1001", "Fotografia", "12/10", "19h", "20h"],
  ["Bruno Teles", "11 90000-1002", "Cerâmica", "12/10", "18h30", "19h30"],
  ["Carla Nunes", "11 90000-1003", "Aquarela", "13/10", "10h", "11h"],
  ["Diego Farias", "11 90000-1004", "Fotografia", "13/10", "14h", "15h"],
  ["Elisa Moura", "11 90000-1005", "Cerâmica", "14/10", "9h", "10h"],
  ["Fábio Reis", "11 90000-1006", "Aquarela", "14/10", "16h", "17h"],
  ["Gabi Torres", "11 90000-1007", "Fotografia", "15/10", "19h", "20h"],
  ["Hugo Lima", "11 90000-1008", "Cerâmica", "15/10", "20h", "21h"],
  ["Inês Couto", "11 90000-1009", "Aquarela", "16/10", "8h30", "9h30"],
  ["João Vidal", "11 90000-1010", "Fotografia", "16/10", "13h", "14h"],
  // The same phone twice: the message goes once.
  ["Ana P.", "11 90000-1001", "Fotografia", "12/10", "19h", "20h"],
  // A digit short.
  ["Kátia Sales", "11 90000-101", "Cerâmica", "17/10", "15h", "16h"],
  ["Lucas Pires", DEMO_BLOCKED_PHONE, "Aquarela", "17/10", "17h", "18h"],
  ["Marta Luz", DEMO_PHONE_WITHOUT_WHATSAPP, "Fotografia", "18/10", "11h", "12h"],
];

export function samplePlanilha(): File {
  const rows = [HEADERS, ...PEOPLE.map((person) => [...person, "30/10"])];
  const csv = rows.map((row) => row.join(",")).join("\r\n");
  return new File([csv], "exemplo-oficinas.csv", { type: "text/csv" });
}
