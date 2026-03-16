import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        wa: {
          green: '#25D366',
          'green-dark': '#128C7E',
          teal: '#075E54',
          'light-green': '#DCF8C6',
          'message-in': '#FFFFFF',
          'message-out': '#DCF8C6',
          bg: '#ECE5DD',
          sidebar: '#FFFFFF',
          header: '#075E54',
        },
      },
      fontFamily: {
        hebrew: ['system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
export default config;
