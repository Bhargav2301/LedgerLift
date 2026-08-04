export const PRODUCT_GUIDE_VERSION = 2;

export const CORE_PRODUCT_GUIDE_TABS = [
  "workspace",
  "statements",
  "exports",
  "pdf-extract",
  "pdf-convert",
  "pdf-organize",
  "pdf-security",
  "mapping-rules",
  "settings",
  "product-guide",
] as const;

export type ProductGuideTab =
  | (typeof CORE_PRODUCT_GUIDE_TABS)[number]
  | "admin"
  | "operations"
  | "developer";

export type ProductGuideStatus = "not_started" | "active" | "completed" | "skipped";
export type ProductGuideRunMode = "auto" | "manual";

export function eligibleProductGuideTabs(role:string, developerMode:boolean):ProductGuideTab[]{
  const tabs:ProductGuideTab[]=[...CORE_PRODUCT_GUIDE_TABS];
  if(role==="admin")tabs.push("admin","operations");
  if(developerMode)tabs.push("developer");
  return tabs;
}

export function parseVisitedProductGuideTabs(value:string,eligible:ProductGuideTab[]):ProductGuideTab[]{
  try{
    const parsed=JSON.parse(value);
    if(!Array.isArray(parsed))return [];
    const allowed=new Set(eligible);
    return Array.from(new Set(parsed.filter((item):item is ProductGuideTab=>typeof item==="string"&&allowed.has(item as ProductGuideTab))));
  }catch{return [];}
}
