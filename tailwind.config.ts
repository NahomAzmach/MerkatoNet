import type { Config } from "tailwindcss";

export default {
  content: ["./client/index.html", "./client/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Archivo Variable", "Noto Sans Ethiopic Variable", "system-ui", "sans-serif"] },
      colors: {
        ink: "#14211b", soft: "#4a5a52", line: "#cfd9d3", mist: "#edf2ee", sheet: "#ffffff",
        forest: { DEFAULT: "#12352a", mid: "#1d5140", light: "#dbe8e0" },
        // The three lanes. `deep` is for text, `wash` for backgrounds.
        a: { DEFAULT: "#26a65b", deep: "#0f5f33", wash: "#e0f4e7" },
        hold: { DEFAULT: "#f5a623", deep: "#7a4b00", wash: "#fdf0d8" },
        b: { DEFAULT: "#d33e36", deep: "#96231d", wash: "#fbe5e3" },
      },
    },
  },
  plugins: [],
} satisfies Config;
