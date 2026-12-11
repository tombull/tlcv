import { cp, rm, stat } from "node:fs/promises";
import path from "node:path";

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const force = args.has("--force");

  const rootDir = process.cwd();
  const sourceDir = path.join(rootDir, "data.example");
  const targetDir = path.join(rootDir, "data");

  if (!(await pathExists(sourceDir))) {
    console.error(`Error: Sample vault not found at ${sourceDir}`);
    process.exit(1);
  }

  if (await pathExists(targetDir)) {
    if (!force) {
      console.error(
        `Error: ${targetDir} already exists. Refusing to overwrite personal vault data. Pass --force to replace it.`,
      );
      process.exit(1);
    }
    await rm(targetDir, { recursive: true, force: true });
  }

  await cp(sourceDir, targetDir, { recursive: true });
  console.log(`Seeded ${targetDir} from ${sourceDir}.`);
}

main().catch((error: unknown) => {
  console.error("Failed to seed data directory:", error);
  process.exit(1);
});
