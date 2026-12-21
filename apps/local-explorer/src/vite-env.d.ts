/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BRAND_HOME_URL?: string | undefined;
  readonly VITE_BRAND_HOME_LABEL?: string | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
