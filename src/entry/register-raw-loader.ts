import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const RAW_SUFFIX = "?raw";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(RAW_SUFFIX) && context.parentURL) {
      const cleanSpecifier = specifier.slice(0, -RAW_SUFFIX.length);
      const resolvedUrl = new URL(cleanSpecifier, context.parentURL);
      return {
        url: `${resolvedUrl.href}${RAW_SUFFIX}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith(RAW_SUFFIX)) {
      const cleanUrl = url.slice(0, -RAW_SUFFIX.length);
      const filePath = fileURLToPath(cleanUrl);
      const content = readFileSync(filePath, "utf-8");
      return {
        format: "module",
        source: `export default ${JSON.stringify(content)};`,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
