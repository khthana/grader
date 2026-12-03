// Next's bundled path-to-regexp ships no types; next-config-redirects.test.ts uses
// it to read redirect sources / destinations exactly as Next does.
declare module "next/dist/compiled/path-to-regexp" {
  export function match(path: string): (pathname: string) => false | { path: string; params: Record<string, unknown> }
  export function compile(path: string): (params: object) => string
}
