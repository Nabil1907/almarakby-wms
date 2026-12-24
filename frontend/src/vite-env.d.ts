/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** The public page's host names, separated by commas. */
  readonly VITE_PUBLIC_ADDRESS?: string;
  /** The system's host name. */
  readonly VITE_SYSTEM_ADDRESS?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
