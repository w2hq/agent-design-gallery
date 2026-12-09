declare module 'postcss-scss/lib/scss-tokenize' {
  import type { Input } from 'postcss';

  export default function tokenizeScss(input: Input): {
    endOfFile(): boolean;
    nextToken(): [kind: string, raw: string, offset: number];
  };
}
