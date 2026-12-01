import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare()],
  build: {
    rolldownOptions: {
      output: {
        /* React en su propio archivo. Sin esto, el empaquetado dejaba a
           la consola y al escáner (que se cargan aparte, con lazy) con
           una referencia rota a React: /admin y /acceso fallaban con
           "Invalid hook call" (error #321) y se quedaban en blanco. */
        codeSplitting: {
          groups: [{ name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
});
