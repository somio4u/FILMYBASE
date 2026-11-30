// Builds the throwaway smoke-test page (smoke/main.jsx) into smoke/dist. Uses only the frontend's own Vite and React plugin.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ root: 'smoke', plugins: [react()], build: { outDir: 'dist', emptyOutDir: true }, base: './' })
