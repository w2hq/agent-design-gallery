import { defineConfig } from 'vite-plus';

const ignorePatterns = [
  '**/*',
  '!**/',
  '!/{src,public,tooling}/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}',
  '!/vite.config.ts',
  '!/adg.config.ts',
  '!/fixtures/*.ts',
  '!/fixtures/**/adg.config.ts',
  '/{.github,assets,design,docs,output,skills}/',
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
    options: { typeAware: true, typeCheck: true },
  },
});
