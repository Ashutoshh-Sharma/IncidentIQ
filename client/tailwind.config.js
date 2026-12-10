/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#f8f9fb',
        surface: '#ffffff',
        panel: '#f2f4f8',
        borderSubtle: '#e2e6ef',
        borderStrong: '#cbd2e0',
        ink: '#111827',
        inkMuted: '#4b5563',
        inkSubtle: '#6b7280',
        accent: '#2563eb',
        accentHover: '#1d4ed8'
      },
      boxShadow: {
        xs: '0 1px 2px 0 rgba(15, 23, 42, 0.04)',
        sm: '0 1px 3px 0 rgba(15, 23, 42, 0.06), 0 1px 2px -1px rgba(15, 23, 42, 0.04)'
      }
    }
  },
  plugins: []
};
