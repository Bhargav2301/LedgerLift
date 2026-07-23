export type CompanySettings = {
  name:string;
  legalName:string;
  address:string;
  city:string;
  state:string;
  postalCode:string;
  phone:string;
  website:string;
  gstin:string;
  exportFooter:string;
  retentionDays:number;
};

export function normalizeCompanySettings(input:Record<string,unknown>):CompanySettings{
  const name=String(input.name||"").trim().slice(0,180);
  if(!name)throw new Error("Workspace name is required");
  return {
    name,
    legalName:String(input.legalName||"").trim().slice(0,180),
    address:String(input.address||"").trim().slice(0,500),
    city:String(input.city||"").trim().slice(0,120),
    state:String(input.state||"").trim().slice(0,120),
    postalCode:String(input.postalCode||"").trim().slice(0,24),
    phone:String(input.phone||"").trim().slice(0,40),
    website:String(input.website||"").trim().slice(0,240),
    gstin:String(input.gstin||"").trim().toUpperCase().slice(0,40),
    exportFooter:(String(input.exportFooter||"").trim()||"Prepared with LedgerLift").slice(0,300),
    retentionDays:Math.min(3650,Math.max(30,Number(input.retentionDays)||365)),
  };
}
