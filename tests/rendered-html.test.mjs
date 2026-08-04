import assert from "node:assert/strict";
import test from "node:test";

const workerUrl = new URL("../dist/server/index.js", import.meta.url);
workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
const { default: worker } = await import(workerUrl.href);
const env={ASSETS:{fetch:async()=>new Response("Not found",{status:404})}};
const ctx={waitUntil(){},passThroughOnException(){}};

test("anonymous workspace visitors are sent through authenticated onboarding",async()=>{
  const response=await worker.fetch(new Request("http://localhost/",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2F");
});

test("anonymous admin visitors return to the admin dashboard after sign-in",async()=>{
  const response=await worker.fetch(new Request("http://localhost/admin",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2Fadmin");
});

test("anonymous operations visitors return to the operations dashboard after sign-in",async()=>{
  const response=await worker.fetch(new Request("http://localhost/admin/operations",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2Fadmin%2Foperations");
});

test("anonymous product guide visitors return to the guide after sign-in",async()=>{
  const response=await worker.fetch(new Request("http://localhost/help",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2Fhelp");
});

test("anonymous PDF tools visitors return to the protected workbench after sign-in",async()=>{
  const response=await worker.fetch(new Request("http://localhost/pdf-tools",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2Fpdf-tools");
});

test("anonymous mapping-rules visitors return to the protected workpaper tool after sign-in",async()=>{
  const response=await worker.fetch(new Request("http://localhost/mapping-rules",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2Fmapping-rules");
});

test("anonymous developer visitors return to the privileged ticket console after sign-in",async()=>{
  const response=await worker.fetch(new Request("http://localhost/developer",{headers:{accept:"text/html"}}),env,ctx);
  assert.equal(response.status,307);
  assert.equal(response.headers.get("location"),"http://localhost/signin-with-chatgpt?return_to=%2Fdeveloper");
});

test("admin directory API rejects anonymous access",async()=>{
  const response=await worker.fetch(new Request("http://localhost/api/admin/users"),env,ctx);
  assert.equal(response.status,401);
  assert.deepEqual(await response.json(),{error:"Authentication required"});
});

for(const path of ["/api/conversions","/api/exports","/api/exports/export-id","/api/pdf-documents","/api/pdf-documents/source","/api/pdf-exports","/api/settings","/api/support-tickets","/api/notifications","/api/developer/tickets","/api/developer/tickets/source","/api/admin/operations","/api/admin/backups","/api/admin/workspaces"]){
  test(`${path} rejects anonymous access`,async()=>{
    const response=await worker.fetch(new Request(`http://localhost${path}`),env,ctx);
    assert.equal(response.status,401);
    assert.deepEqual(await response.json(),{error:"Authentication required"});
  });
}

test("health probe reports a degraded database without exposing details",async()=>{
  const response=await worker.fetch(new Request("http://localhost/api/health"),env,ctx);
  assert.equal(response.status,503);
  const payload=await response.json();
  assert.equal(payload.status,"degraded");
  assert.equal(payload.database,"unreachable");
  assert.equal(Object.hasOwn(payload,"error"),false);
});
