/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bd: {
          green: '#006a4e',
          emerald: '#10b981',
          red: '#f42a41',
          dark: '#070d0c',
          panel: '#0f1917',
        },
      },
    },
  },
  plugins: [],
};
