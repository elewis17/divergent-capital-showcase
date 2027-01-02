import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  // UAT preview is served from /uat/company/ on gh-pages; production stays at the root.
  base: mode === "uat" ? "/uat/company/" : "/",
  server: {
    host: "127.0.0.1",
    port: 8080,
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    // Keep the public UAT preview out of search results.
    mode === "uat" && {
      name: "uat-noindex",
      transformIndexHtml: (html: string) =>
        html.replace("<head>", '<head>\n    <meta name="robots" content="noindex, nofollow, noarchive" />'),
    },
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
