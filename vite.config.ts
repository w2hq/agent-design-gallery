import { defineConfig } from 'vite-plus';

const ignorePatterns = [
  '**/*',
  '!**/',
  '!/{src,public,tooling}/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}',
  '!/vite.config.ts',
  '/{.github,assets,design,docs,fixtures,output,skills}/',
];

export default defineConfig({
  fmt: {
    ignorePatterns,
    singleQuote: true,
    arrowParens: 'avoid',
    printWidth: 120,
  },
  lint: {
    ignorePatterns,
    options: { typeAware: false, typeCheck: false },
  },
});
