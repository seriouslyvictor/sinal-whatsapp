/**
 * Demo mode (docs/demo.md): the whole app in the browser, on made-up data. The
 * flag is read when the app is built, so a normal build never loads the rest of lib/demo.
 */
export const IS_DEMO = process.env.NEXT_PUBLIC_DEMO === "1";

/** The path the demo is served under, such as "/sinal"; empty at the root of a domain. */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
