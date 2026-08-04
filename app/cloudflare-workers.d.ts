declare module "cloudflare:workers" {
  export const env: {
    DB?: unknown;
    BUCKET?: {
      get(key:string):Promise<{body:ReadableStream;httpMetadata?:{contentType?:string};size?:number}|null>;
      put(key:string,value:ReadableStream|ArrayBuffer|Uint8Array,options?:{httpMetadata?:{contentType?:string};customMetadata?:Record<string,string>}):Promise<unknown>;
      delete(key:string|string[]):Promise<void>;
    };
    LEDGERLIFT_BOOTSTRAP_ADMIN_EMAIL?: string;
    LEDGERLIFT_BOOTSTRAP_WORKSPACE_NAME?: string;
    LEDGERLIFT_APP_ENV?: "development"|"staging"|"production";
    LEDGERLIFT_RELEASE?: string;
    PADDLEOCR_BASE_URL?: string;
    PADDLEOCR_AUTH_TOKEN?: string;
  };
}
