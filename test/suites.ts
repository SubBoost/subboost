export const coreTests = "packages/core/src/**/*.test.{ts,tsx}";

export const publicTests = [
  coreTests,
  "packages/server-core/src/**/*.test.{ts,tsx}",
  "packages/ui/src/**/*.test.{ts,tsx}",
  "local/**/*.test.{ts,tsx}",
  "test/regression/**/*.test.{ts,tsx}",
];
