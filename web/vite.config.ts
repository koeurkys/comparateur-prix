import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Comparateur de prix", short_name: "Prix", lang: "fr", start_url: "/", display: "standalone",
        description: "Comparez les prix des magasins et préparez vos courses.",
        theme_color: "#ffffff", background_color: "#ffffff",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      // L'API n'est jamais mise en cache hors ligne : un vieux prix y passerait pour un prix actuel.
      workbox: { navigateFallbackDenylist: [/^\/api\//], globPatterns: ["**/*.{js,css,html,svg,png,woff2}"] },
    }),
  ],
  server: { port: 5173, proxy: { "/api": "http://localhost:3000" } },
});
