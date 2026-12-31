import { defineConfig } from "vitest/config";
import { publicTests } from "./test/suites";
import path from "node:path";
import { transformWithOxc } from "vite";

function tsxTransformPlugin() {
  return {
    name: "subboost-public-vitest-tsx-transform",
    enforce: "pre" as const,
    async transform(code: string, id: string) {
      const filePath = id.split("?")[0].replace(/\\/g, "/");
      if (!filePath.endsWith(".tsx")) return null;

      return transformWithOxc(code, id, {
        jsx: {
          runtime: "automatic",
          importSource: "react",
        },
        sourcemap: true,
      });
    },
  };
}

export default defineConfig({
  plugins: [tsxTransformPlugin()],
  test: {
    environment: "node",
    setupFiles: ["./test/setup-runtime.ts"],
    include: publicTests,
    restoreMocks: true,
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(__dirname, "local/src"),
      "@local": path.resolve(__dirname, "local/src"),
      "@subboost/core": path.resolve(__dirname, "packages/core/src"),
      "@subboost/server-core": path.resolve(__dirname, "packages/server-core/src"),
      "@subboost/ui": path.resolve(__dirname, "packages/ui/src"),
      "@subboost/config": path.resolve(__dirname, "packages/config"),
    },
  },
});
