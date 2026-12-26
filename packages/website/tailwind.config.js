/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx}",
    "./page-components/**/*.{js,ts,jsx,tsx}",
    "./page-modules/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        vb: {
          bg: "rgb(var(--vb-color-bg-rgb) / <alpha-value>)",
          surface: "rgb(var(--vb-color-surface-rgb) / <alpha-value>)",
          "surface-muted": "rgb(var(--vb-color-surface-muted-rgb) / <alpha-value>)",
          "surface-elevated": "rgb(var(--vb-color-surface-elevated-rgb) / <alpha-value>)",
          ink: "rgb(var(--vb-color-ink-rgb) / <alpha-value>)",
          "ink-secondary": "rgb(var(--vb-color-ink-secondary-rgb) / <alpha-value>)",
          "ink-muted": "rgb(var(--vb-color-ink-muted-rgb) / <alpha-value>)",
          border: "rgb(var(--vb-color-border-rgb) / <alpha-value>)",
          "border-strong": "rgb(var(--vb-color-border-strong-rgb) / <alpha-value>)",
          accent: "rgb(var(--vb-color-accent-rgb) / <alpha-value>)",
          "accent-hover": "rgb(var(--vb-color-accent-hover-rgb) / <alpha-value>)",
          "accent-ink": "rgb(var(--vb-color-accent-ink-rgb) / <alpha-value>)",
          "accent-soft": "rgb(var(--vb-color-accent-soft-rgb) / <alpha-value>)",
          header: "rgb(var(--vb-color-header-bg-rgb) / <alpha-value>)",
          "header-border": "rgb(var(--vb-color-header-border-rgb) / <alpha-value>)",
        },
      },
      borderRadius: {
        "vb-sm": "var(--vb-radius-sm)",
        "vb-md": "var(--vb-radius-md)",
        "vb-lg": "var(--vb-radius-lg)",
        "vb-pill": "var(--vb-radius-pill)",
      },
      boxShadow: {
        "vb-sm": "var(--vb-shadow-sm)",
        "vb-md": "var(--vb-shadow-md)",
        "vb-card": "var(--vb-shadow-card)",
      },
      fontFamily: {
        "vb-body": "var(--vb-font-body)",
        "vb-heading": "var(--vb-font-heading)",
        "vb-mono": "var(--vb-font-mono)",
      },
    },
  },
  plugins: [],
};
