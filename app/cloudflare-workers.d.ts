declare module "cloudflare:workers" {
  export const env: {
    DB?: unknown;
    LEDGERLIFT_BOOTSTRAP_ADMIN_EMAIL?: string;
    LEDGERLIFT_BOOTSTRAP_WORKSPACE_NAME?: string;
    LEDGERLIFT_APP_ENV?: "development"|"staging"|"production";
    LEDGERLIFT_RELEASE?: string;
  };
}
