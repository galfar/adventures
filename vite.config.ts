import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built site can be hosted in any folder of any static web host.
  base: './',
  build: {
    target: 'es2022',
    // Three pages: the player (index.html), the editor (editor.html) and the intro animation.
    rollupOptions: { input: ['index.html', 'editor.html', 'intro.html'] },
    // Blockly is one big file (about 640 kB). It is loaded only when the block editor
    // is first opened, so the size is expected and not a problem to warn about.
    chunkSizeWarningLimit: 800,
  },
});
