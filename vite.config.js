import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 3000 },
  build: {
    // Kept as "build" (the old react-scripts folder) so hosting settings still match
    outDir: "build",
    // Older phones and browsers are common at the counters; don't require the newest ones
    target: ["es2020", "chrome87", "safari14", "firefox78", "edge88"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/setupTests.js",
    // supabase/functions has its own tests, run with node --test
    include: ["src/**/*.test.{js,jsx}"],
  },
});
