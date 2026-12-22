// Testlerin kullandığı Node modüllerinin en küçük tür tanımı; projede Node türleri kurulu değildir.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
}
declare module 'node:process' {
  const process: { env: Record<string, string | undefined>; cwd(): string };
  export default process;
}
