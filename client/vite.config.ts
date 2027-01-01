import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

const APP_NAME = (process.env.VITE_APP_NAME || "").trim() || "Vrindavan Property Hub";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "favicon-32x32.png", "favicon-96x96.png", "apple-touch-icon.png", "logo.png", "push-sw.js"],
      manifest: {
        name: APP_NAME,
        short_name: APP_NAME.length <= 12 ? APP_NAME : "VP Hub CRM",
        description: "Vrindavan Property Hub CRM — leads, properties, pipeline, site visits, reports",
        theme_color: "#8b1e3f",
        background_color: "#ffffff",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        scope: "/",
        icons: [
          { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // Precache the app shell; API/uploads always go to the network so data
        // stays live and in-sync across every device.
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api/, /^\/uploads/],
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        cleanupOutdatedCaches: true,
        // Push + notification-click handlers (public/push-sw.js).
        importScripts: ["/push-sw.js"],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:4000", changeOrigin: true },
      "/uploads": { target: "http://localhost:4000", changeOrigin: true },
    },
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          charts: ["recharts"],
          excel: ["xlsx"],
        },
      },
    },
  },
});
