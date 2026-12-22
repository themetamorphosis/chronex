// Lets the tests use the app's own TypeScript, which Node can't read by itself.
import { join } from "node:path";
import { runnerImport } from "vite";

export const source = async (file) =>
  (await runnerImport(join(import.meta.dirname, "../src", file), { configFile: false, logLevel: "error" })).module;
