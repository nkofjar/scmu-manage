/** @type {import('tailwindcss').Config} */
export default {
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{js,jsx}'],
  },
  theme: {
    extend: {
      colors: {
        brand: {
          200: '#BFDBFE',
          300: '#93C5FD',
          700: '#1E40AF',
          400: '#60A5FA',
          500: '#2563EB',
          600: '#1D4ED8',
        },
        zinc: {
          800: '#27272A',
          850: '#1F1F23',
          900: '#18181B',
          950: '#09090B',
        },
      },
      fontFamily: {
        display: ['system-ui', '"Segoe UI"', 'sans-serif'],
        body: ['system-ui', '"Segoe UI"', 'sans-serif'],
        mono: ['ui-monospace', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
