import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { VaultStore } from "../core/ports/vault-store";

const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

function isNodeErrno(err: unknown, code: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === code
  );
}

export class LocalFsVaultStore implements VaultStore {
  private readonly resolvedRoot: string;

  constructor(rootDir: string) {
    this.resolvedRoot = path.resolve(rootDir);
  }

  private resolveSafePath(relPath: string, allowEmpty: boolean): string {
    if (relPath.includes("\0")) {
      throw new Error(`Invalid vault path (null byte): "${relPath}"`);
    }
    if (relPath.includes("\\")) {
      throw new Error(`Invalid vault path (backslash): "${relPath}"`);
    }
    if (relPath.startsWith("/") || WINDOWS_DRIVE_PREFIX.test(relPath)) {
      throw new Error(`Invalid vault path (absolute): "${relPath}"`);
    }

    if (relPath === "") {
      if (allowEmpty) {
        return this.resolvedRoot;
      }
      throw new Error("Invalid vault path: path must not be empty");
    }

    const trimmed =
      allowEmpty && relPath.endsWith("/") ? relPath.slice(0, -1) : relPath;
    if (trimmed === "") {
      throw new Error(`Invalid vault path: "${relPath}"`);
    }

    const segments = trimmed.split("/");
    for (const segment of segments) {
      if (segment === "" || segment === "." || segment === "..") {
        throw new Error(`Invalid vault path segment in "${relPath}"`);
      }
    }

    const resolved = path.resolve(this.resolvedRoot, ...segments);
    const rootWithSep = this.resolvedRoot.endsWith(path.sep)
      ? this.resolvedRoot
      : `${this.resolvedRoot}${path.sep}`;

    if (resolved !== this.resolvedRoot && !resolved.startsWith(rootWithSep)) {
      throw new Error(`Vault path escapes root directory: "${relPath}"`);
    }

    if (!allowEmpty && resolved === this.resolvedRoot) {
      throw new Error(
        `Vault path must reference a file inside root: "${relPath}"`,
      );
    }

    return resolved;
  }

  async list(prefix: string): Promise<string[]> {
    const startDir = this.resolveSafePath(prefix, true);
    const results: string[] = [];

    const walk = async (dir: string): Promise<void> => {
      let entries: import("node:fs").Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (err) {
        if (isNodeErrno(err, "ENOENT")) {
          return;
        }
        throw err;
      }

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          const rel = path
            .relative(this.resolvedRoot, fullPath)
            .split(path.sep)
            .join("/");
          results.push(rel);
        }
      }
    };

    await walk(startDir);
    return results.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  async read(relPath: string): Promise<string | null> {
    const absPath = this.resolveSafePath(relPath, false);
    try {
      return await readFile(absPath, "utf-8");
    } catch (err) {
      if (isNodeErrno(err, "ENOENT")) {
        return null;
      }
      throw err;
    }
  }

  async write(relPath: string, content: string): Promise<void> {
    const absPath = this.resolveSafePath(relPath, false);
    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, content, "utf-8");
  }

  async delete(relPath: string): Promise<void> {
    const absPath = this.resolveSafePath(relPath, false);
    try {
      await unlink(absPath);
    } catch (err) {
      if (isNodeErrno(err, "ENOENT")) {
        return;
      }
      throw err;
    }
  }
}
