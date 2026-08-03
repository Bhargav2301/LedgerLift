import type { ProductGuideTab } from "./product-guide-model";

export function announceProductGuideTab(tab:ProductGuideTab){
  window.dispatchEvent(new CustomEvent("ledgerlift:guide-tab",{detail:{tab}}));
}
