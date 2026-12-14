import { existsSync } from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { LocalFsVaultStore } from "../adapters/local-fs-vault-store";
import { PlaywrightPdfRenderer } from "../adapters/playwright-pdf-renderer";
import { createApp } from "../api/app";
import { createDecisionRegistry } from "../core/decision";
import { createLlmRegistry, createUsageTracker } from "../core/llm";
import { VaultRepository } from "../core/vault/repository";

try {
  process.loadEnvFile();
} catch {
  // .env file is optional in local development
}

function resolveDataDir(): string {
  const envDataDir = process.env.DATA_DIR?.trim();
  if (envDataDir) {
    return path.resolve(envDataDir);
  }

  const localDataDir = path.resolve("data");
  if (existsSync(localDataDir)) {
    return localDataDir;
  }

  return path.resolve("data.example");
}

const dataDir = resolveDataDir();
const port = Number(process.env.PORT ?? 3001);
const hostname = "127.0.0.1";

const vaultStore = new LocalFsVaultStore(dataDir);
const vaultRepo = new VaultRepository(vaultStore);
const pdfRenderer = new PlaywrightPdfRenderer();
const llmRegistry = createLlmRegistry(process.env);
const decisionRegistry = createDecisionRegistry(process.env, llmRegistry);
const usageTracker = createUsageTracker(vaultStore, process.env);

const app = createApp({
  vaultRepo,
  pdfRenderer,
  llmRegistry,
  decisionRegistry,
  usageTracker,
  dataDir,
});

const server = serve(
  {
    fetch: app.fetch,
    hostname,
    port,
  },
  (info) => {
    console.log(
      `tlcv API server listening at http://${hostname}:${info.port} (dataDir: ${dataDir})`,
    );
  },
);

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`\nReceived ${signal}; shutting down tlcv API server...`);

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });

  await pdfRenderer.close();
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
