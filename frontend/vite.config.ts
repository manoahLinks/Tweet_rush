import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Cross-origin isolation lets Zama's WASM encryption use threads instead of blocking the page.
// Any host serving the built app must send these two headers too (see vercel.json).
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  plugins: [react()],
  server: { headers: isolation },
  preview: { headers: isolation },
});
