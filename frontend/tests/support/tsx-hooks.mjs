// Test-only module hooks so Node can import the app's React components (.tsx) without a
// browser or bundler: transpiles project TypeScript with the project's own `typescript`
// package, resolves extensionless relative imports like Vite does, and loads JSON as a
// default export. Not used by the app build.
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const EXTENSIONS = [".ts", ".tsx", "/index.ts", "/index.tsx"];
const isProjectFile = (url) => url.startsWith("file:") && !url.includes("/node_modules/");

registerHooks({
  resolve(specifier, context, nextResolve) {
    const relative = specifier.startsWith("./") || specifier.startsWith("../");
    if (relative && context.parentURL && !/\.(m?[jt]sx?|json)$/.test(specifier)) {
      for (const ext of EXTENSIONS) {
        const url = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!isProjectFile(url)) return nextLoad(url, context);
    // Firebase needs real project keys; components under test never sign in, so give
    // them a signed-out auth object instead of initialising the SDK.
    if (url.endsWith("/src/lib/firebase.ts")) {
      return { format: "module", source: "export const auth = { currentUser: null };\nexport default {};\n", shortCircuit: true };
    }
    if (url.endsWith(".json")) {
      return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
    }
    if (/\.tsx?$/.test(url)) {
      const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
        fileName: fileURLToPath(url),
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          isolatedModules: true,
        },
      });
      // Vite's import.meta.env does not exist in Node.
      const env = 'import.meta.env ??= { DEV: false, PROD: true, MODE: "test" };\n';
      return { format: "module", source: env + outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
