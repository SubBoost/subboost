import { coreTests } from "./test/suites";
import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [coreTests],
  },
  resolve: {
    alias: {
      "@subboost/core": path.resolve(__dirname, "packages/core/src"),
      "@subboost/server-core": path.resolve(__dirname, "packages/server-core/src"),
    },
  },
});
