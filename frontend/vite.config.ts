import { defineConfig } from "vite";
export default defineConfig({
  server: {
    host: "127.0.0.1",
    proxy: {
      "^/api/": {
        target: "http://127.0.0.1:" + (process.env.API_PORT || 3001),
        rewrite: (p) => p.slice(4),
      },
    },
  },
});
