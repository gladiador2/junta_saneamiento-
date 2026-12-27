import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  // Next resuelve «server-only» por su cuenta; acá alcanza con su versión vacía
  resolve: { alias: { "@": path.resolve(import.meta.dirname), "server-only": path.resolve(import.meta.dirname, "node_modules/next/dist/compiled/server-only/empty.js") } },
  // Cada proceso usa su propia base: los archivos corren a la vez sin pisarse
  // Con la máquina ocupada, armar un PDF puede pasar los 5 segundos que vienen de fábrica
  test: { testTimeout: 20_000, include: ["tests/**/*.test.ts"], globalSetup: ["tests/databases.ts"], setupFiles: ["tests/setup.ts"], maxWorkers: 4 },
})
