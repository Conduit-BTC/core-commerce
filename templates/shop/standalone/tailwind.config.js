import shopPreset from "./src/ui/tailwind.preset.js"

/** @type {import('tailwindcss').Config} */
export default {
  presets: [shopPreset],
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
}
