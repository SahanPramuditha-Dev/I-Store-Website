/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // The store palette. Existing slate and indigo classes pick these up.
        slate: {
          50: '#f8f8fb', 100: '#f1f1f7', 200: '#e2e3ec', 300: '#c9cbd9', 400: '#a0a3c0', 500: '#676b86',
          600: '#565b73', 700: '#3f4265', 800: '#24264a', 900: '#1b1c38', 950: '#12132a',
        },
        indigo: {
          50: '#f4f3fd', 100: '#eeedfb', 200: '#d6d3f7', 300: '#b7b3fb', 400: '#8f8af5', 500: '#5b52dd',
          600: '#4338ca', 700: '#372daf', 800: '#2f2796', 900: '#28236f', 950: '#1c1d3f',
        },
        glass: 'rgba(255,255,255,0.08)',
        brand: {
          DEFAULT: 'var(--brand-primary)',
          hover: 'var(--brand-hover)',
          active: 'var(--brand-active)',
          subtle: 'var(--brand-subtle)',
        },
        surface: {
          DEFAULT: 'var(--surface-card)',
          ground: 'var(--surface-ground)',
          card: 'var(--surface-card)',
          elevated: 'var(--surface-elevated)',
          sidebar: 'var(--surface-sidebar)',
          input: 'var(--surface-input)',
        },
        token: {
          text: {
            primary: 'var(--text-primary)',
            secondary: 'var(--text-secondary)',
            muted: 'var(--text-muted)',
            disabled: 'var(--text-disabled)',
            inverse: 'var(--text-inverse)',
          },
          border: {
            DEFAULT: 'var(--border-default)',
            subtle: 'var(--border-subtle)',
            strong: 'var(--border-strong)',
            interactive: 'var(--border-interactive)',
            focus: 'var(--border-focus)',
          },
        },
        semantic: {
          success: {
            DEFAULT: 'var(--color-success)',
            text: 'var(--color-success-text)',
            bg: 'var(--color-success-bg)',
            border: 'var(--color-success-border)',
          },
          warning: {
            DEFAULT: 'var(--color-warning)',
            text: 'var(--color-warning-text)',
            bg: 'var(--color-warning-bg)',
            border: 'var(--color-warning-border)',
          },
          danger: {
            DEFAULT: 'var(--color-danger)',
            text: 'var(--color-danger-text)',
            bg: 'var(--color-danger-bg)',
            border: 'var(--color-danger-border)',
          },
          info: {
            DEFAULT: 'var(--color-info)',
            text: 'var(--color-info-text)',
            bg: 'var(--color-info-bg)',
            border: 'var(--color-info-border)',
          },
          ai: {
            DEFAULT: 'var(--color-ai)',
            text: 'var(--color-ai-text)',
            bg: 'var(--color-ai-bg)',
            border: 'var(--color-ai-border)',
          },
        },
      },
    },
  },
  darkMode: 'class',
  plugins: [],
}
