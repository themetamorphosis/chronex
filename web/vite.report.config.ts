import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The page of a saved report as one script and one style, which the app puts into the file. See web/src/report/save.ts. */
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: "dist/report",
    cssCodeSplit: false,
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      input: "src/report/saved.tsx",
      output: { entryFileNames: "page.js", assetFileNames: "page[extname]", codeSplitting: false },
    },
  },
});
