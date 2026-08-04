import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read=path=>readFile(new URL(`../${path}`,import.meta.url),"utf8");

test("product guide progress is durable, account-scoped, and auditable",async()=>{
  const [schema,route]=await Promise.all([read("db/schema.ts"),read("app/api/product-guide/route.ts")]);
  assert.match(schema,/productGuideAutoStartedAt/);
  assert.match(schema,/productGuideVisitedTabsJson/);
  assert.match(schema,/productGuideReplayCount/);
  assert.match(route,/memberSession\(\)/);
  assert.match(route,/eq\(users\.id,session\.member\.id\)/);
  assert.match(route,/product_guide\.auto_started/);
  assert.match(route,/product_guide\.completed/);
  assert.match(route,/product_guide\.skipped/);
  assert.match(route,/product_guide\.replayed/);
  assert.match(route,/if\(!row\.productGuideAutoStartedAt\)/);
  assert.match(route,/productGuideReplayCount:sql`\$\{users\.productGuideReplayCount\} \+ 1`/);
});

test("the animated tutorial waits for each tab and supports skip and replay",async()=>{
  const [tour,replay,workspace,pdfTools,layout]=await Promise.all([
    read("app/product-tour.tsx"),
    read("app/product-guide-replay.tsx"),
    read("app/workspace-client.tsx"),
    read("app/pdf-tools/pdf-tools-client.tsx"),
    read("app/layout.tsx"),
  ]);
  assert.match(layout,/<ProductTour \/>/);
  assert.match(tour,/state\.visitedTabs\.includes\(tab\)/);
  assert.match(tour,/ledgerlift:guide-tab/);
  assert.match(tour,/Skip tutorial/);
  assert.match(tour,/Finish this tab/);
  assert.match(tour,/The next guide appears only after you switch to another menu tab/);
  assert.match(replay,/action:"start_replay"/);
  assert.match(replay,/window\.location\.assign\("\/\?guide=replay"\)/);
  assert.match(workspace,/announceProductGuideTab\("statements"\)/);
  assert.match(workspace,/announceProductGuideTab\("exports"\)/);
  assert.match(pdfTools,/mode==="detect"\?"pdf-extract":`pdf-\$\{mode\}`/);
  assert.match(pdfTools,/announceProductGuideTab/);
});

test("the Product Guide documents the full workflow and replay behavior",async()=>{
  const help=await read("app/help/page.tsx");
  assert.match(help,/From PDF upload to reviewed output/);
  assert.match(help,/First login/);
  assert.match(help,/Progressive tabs/);
  assert.match(help,/Skip safely/);
  assert.match(help,/Replay anytime/);
  assert.match(help,/Convert a bank statement/);
  assert.match(help,/Use PDF Tools/);
  assert.match(help,/Review without hiding uncertainty/);
  assert.match(help,/<ProductGuideReplay\/>/);
});
