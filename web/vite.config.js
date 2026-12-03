import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const packageLock = JSON.parse(readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8'));
const dependencyNames = [
  ...Object.keys(packageJson.dependencies || {}),
  ...Object.keys(packageJson.devDependencies || {}),
];
const dependencyVersions = Object.fromEntries(dependencyNames.map(name => [
  name,
  packageLock.packages?.['node_modules/' + name]?.version || packageJson.dependencies?.[name] || packageJson.devDependencies?.[name] || 'unknown',
]));
const buildInfo = {
  appVersion: packageJson.version,
  dependencyVersions,
  nodeVersion: process.version,
};

export default defineConfig({
  base: './',
  define: {
    __GDC_LENS_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
