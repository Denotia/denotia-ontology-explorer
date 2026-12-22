import { readFile } from "node:fs/promises";
import { expect,test } from "./harness.js";

test("[REQ-CON-007] lazily mounts bounded walkthroughs without hiding omitted mapping counts", async ({page}) => {
  await page.goto("/#/concept/concept%3AFlights%3A%3AAirport?workspace=ossie-flights&view=graph");
  await expect(page.getByTestId("graph-viewport")).toHaveAttribute("data-layout","Layout ready",{timeout:20_000});
  const walkthrough = page.locator(".ose-hud-top-left details").filter({hasText:"Explore walkthroughs"});
  const summary = walkthrough.locator("summary");
  await expect(walkthrough.locator("li")).toHaveCount(0);
  await summary.focus();
  await summary.press("Enter");
  const grounding = walkthrough.locator("section").filter({hasText:"Three-layer grounding"});
  await expect(grounding.getByRole("button")).toHaveCount(8);
  await expect(grounding).toContainText("Showing 8 of 12 matching items.");
  await summary.press("Enter");
  await expect(walkthrough.locator("li")).toHaveCount(0);
});

test("[REQ-CON-002] [REQ-CON-011] [REQ-DEF-002] [REQ-VOC-006] FOAF exposes exact description spans, expanded IRIs and ordered ORM roles", async ({page}) => {
  await page.goto("/#/concept/concept%3Afoaf%3A%3APerson?workspace=ossie-foaf&view=table");
  await expect(page.locator("#inspector-heading")).toHaveText("Person");
  const detail = page.getByRole("region",{name:"Person",exact:true});
  await expect(detail).toContainText("http://xmlns.com/foaf/0.1/Person");
  await page.getByText("Description source",{exact:true}).click();
  await expect(page.locator(".ose-inspector details[open] mark")).toHaveText('"A person."');
  await expect(page.locator(".ose-inspector details[open]").filter({has:page.locator("mark")})).toContainText("/ontology/0/description");
  await page.getByRole("tab",{name:"Source",exact:true}).click();
  await expect(detail).toContainText("http://www.w3.org/2002/07/owl#equivalentClass");
  await page.getByRole("tab",{name:"Relationships",exact:true}).click();
  await detail.getByRole("button",{name:"ORM role-box notation"}).click();
  await expect(detail.locator("ol.ose-role-boxes").first()).toContainText("Role 0");
  await expect(detail.locator("ol.ose-role-boxes [data-unique-role=true]").first()).toBeVisible();
  await page.getByTestId("relationship-closure-toggle").click();
  await expect(detail.getByRole("heading",{name:"Inherited requires"})).toBeVisible();
});

test("[REQ-PRO-001] [REQ-PRO-002] [REQ-PRO-003] [REQ-VOC-003] [REQ-VOC-004] [REQ-VOC-005] browses registered PL supplements and navigates governed terminology in both directions", async ({page,checkA11y}) => {
  await page.goto("/#/profiles?workspace=property-lease&profile=pl");
  const browser = page.getByRole("region",{name:"Profiles & Companion Browser"});
  await expect(browser).toContainText("Country: PL");
  await expect(browser).toContainText("Umowa najmu");
  await browser.getByRole("button",{name:"property.lease.lease",exact:true}).first().click();
  await expect(page.locator("#inspector-heading")).toHaveText("Lease Agreement");
  await expect(page.getByTestId("concept-base-description")).not.toContainText("umowa najmu");
  await page.getByRole("tab",{name:"Vocab & Profiles"}).click();
  await expect(page.getByRole("region",{name:"Profile Supplements"})).toContainText("umowa najmu");
  await page.getByRole("button",{name:"Vocabularies & Glossary",exact:true}).click();
  await browser.getByRole("combobox",{name:"Inventory view"}).selectOption("table");
  const table = browser.getByRole("table",{name:"Terminology inventory"});
  await table.getByRole("button",{name:"Name",exact:true}).click();
  await expect(table.getByRole("columnheader",{name:"Name"})).toHaveAttribute("aria-sort","descending");
  await table.getByRole("button",{name:"lease_activity",exact:true}).click();
  const item = page.getByTestId("companion-item-detail");
  await expect(item).toContainText("Non-exhaustive open set");
  await item.getByRole("button",{name:"property.lease.lease.activity_type",exact:true}).click();
  await expect(page.locator("#inspector-heading")).toHaveText("activity_type");
  await page.goBack();
  await expect(item).toContainText("lease_activity");
  await browser.getByRole("tab",{name:"Reference Data"}).click();
  await expect(browser.getByText(/Non-inference warning/).first()).toBeVisible();
  await checkA11y();
});

test("[REQ-CNV-001] [REQ-CNV-004] downloads the local RDF preview and its byte-matching fidelity report", async ({page,checkA11y}) => {
  await page.goto("/#/converters?workspace=ossie-foaf");
  await page.getByLabel("Export format",{exact:true}).selectOption("turtle");
  await page.getByRole("button",{name:"Preview conversion"}).click();
  const get = async (label:string) => {
    const finished = page.waitForEvent("download");
    await page.getByRole("button",{name:label,exact:true}).click();
    return readFile((await (await finished).path())!,"utf8");
  };
  const report = JSON.parse(await get("Download fidelity report"));
  const ttl = await get("Download ontology.ttl");
  expect(ttl).toContain("Person");
  expect(report.outputArtifacts[0].content).toBe(ttl);
  expect(report.unconvertibleItems).toBeInstanceOf(Array);
  await checkA11y();
});
