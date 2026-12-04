import { defineConfig } from 'vite'

export default defineConfig({
  // "./" keeps asset URLs relative so the app works from a GitHub Pages
  // subpath (e.g. /pokemon-champions-app/) and from Capacitor file:// URLs.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
