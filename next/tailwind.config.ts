import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./config/**/*.{js,ts}",
  ],
  safelist: [
    // 运动类型 TAG 颜色
    'bg-purple-100', 'text-purple-700',
    'bg-violet-100', 'text-violet-700',
    'bg-fuchsia-100', 'text-fuchsia-700',
    'bg-orange-100', 'text-orange-700',
    'bg-amber-100', 'text-amber-700',
    'bg-blue-100', 'text-blue-700',
    'bg-sky-100', 'text-sky-700',
    'bg-cyan-100', 'text-cyan-700',
    'bg-red-100', 'text-red-700',
    'bg-rose-100', 'text-rose-700',
    'bg-green-100', 'text-green-700',
    'bg-emerald-100', 'text-emerald-700',
    'bg-lime-100', 'text-lime-700',
    'bg-teal-100', 'text-teal-700',
    'bg-indigo-100', 'text-indigo-700',
    'bg-yellow-100', 'text-yellow-700',
    'bg-gray-100', 'text-gray-700',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#f0fdfa',
          100: '#ccfbf1',
          200: '#99f6e4',
          300: '#5eead4',
          400: '#2dd4bf',
          500: '#14b8a6',
          600: '#0d9488',
          700: '#0f766e',
          800: '#115e59',
          900: '#134e4a',
        },
        neo: {
          yellow: '#FFE600',
          pink: '#FF6B9D',
          blue: '#00D4FF',
          green: '#00FF94',
          purple: '#B967FF',
          orange: '#FF9500',
          red: '#FF4757',
          white: '#FFFFFF',
          black: '#000000',
        },
        background: 'rgb(var(--background) / <alpha-value>)',
        surface: 'rgb(var(--surface) / <alpha-value>)',
        'surface-muted': 'rgb(var(--surface-muted) / <alpha-value>)',
        foreground: 'rgb(var(--foreground) / <alpha-value>)',
        'muted-foreground': 'rgb(var(--muted-foreground) / <alpha-value>)',
        'subtle-foreground': 'rgb(var(--subtle-foreground) / <alpha-value>)',
        border: 'rgb(var(--border) / <alpha-value>)',
        'border-muted': 'rgb(var(--border-muted) / <alpha-value>)',
      },
      boxShadow: {
        'neo': '4px 4px 0px 0px #000000',
        'neo-hover': '6px 6px 0px 0px #000000',
        'neo-sm': '2px 2px 0px 0px #000000',
        'neo-lg': '8px 8px 0px 0px #000000',
      },
      borderWidth: {
        'neo': '3px',
        'neo-lg': '4px',
      },
      borderRadius: {
        'neo': '0px',
        'neo-sm': '4px',
      },
    },
  },
  plugins: [],
};
export default config;
