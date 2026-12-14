/// <reference types="vite/client" />

declare module "@iyulab/undoc/undoc_wasm_bg.js" {
  export {
    OfficeDocument,
    parse,
    supportedFormats,
  } from "@iyulab/undoc";
  export function __wbg_set_wasm(val: WebAssembly.Exports): void;
}
