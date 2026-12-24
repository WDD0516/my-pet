import { builtinModules } from 'node:module';
import { defineConfig } from 'tsdown';

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
]);
const MAIN_EXTERNAL = new Set(['electron', 'bufferutil', 'utf-8-validate']);

export default defineConfig([
  {
    entry: {
      bootstrap: 'src/main/bootstrap.ts',
    },
    outDir: 'dist/main',
    format: ['esm'],
    platform: 'node',
    target: 'es2022',
    dts: false,
    clean: true,
    noExternal: (id) =>
      !id.startsWith('.') &&
      !id.startsWith('/') &&
      !MAIN_EXTERNAL.has(id) &&
      !NODE_BUILTINS.has(id) &&
      !id.startsWith('node:'),
    external: ['electron', /^node:/, 'bufferutil', 'utf-8-validate'],
  },
  {
    entry: {
      'pet-preload': 'src/preload/pet-preload.ts',
      'app-preload': 'src/preload/app-preload.ts',
    },
    outDir: 'dist/preload',
    format: ['cjs'],
    platform: 'node',
    target: 'es2022',
    dts: false,
    clean: true,
    external: ['electron', /^node:/],
  },
  {
    entry: {
      app: 'src/renderer/pet/index.ts',
    },
    outDir: 'dist/renderer/pet',
    format: ['iife'],
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    external: [/^node:/],
    outputOptions: {
      entryFileNames: 'app.js',
    },
  },
  {
    entry: {
      app: 'src/renderer/app/main.tsx',
    },
    outDir: 'dist/renderer/app',
    format: ['iife'],
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    noExternal: [/^react(\/|$)/, /^react-dom(\/|$)/],
    external: [/^node:/],
    outputOptions: {
      entryFileNames: 'app.js',
    },
  },
]);
