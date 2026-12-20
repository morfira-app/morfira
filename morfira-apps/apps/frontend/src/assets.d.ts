/** Vite delivers files with `?url` as an address from the bundle (e.g. the report font, ADR 0318). */
declare module '*?url' {
  const url: string;
  export default url;
}
