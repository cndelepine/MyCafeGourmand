import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { recipeCatalog } from "../src/content/catalog";
import { LandingPage } from "../src/components/landing-page";

test("family homepages keep illustrated category and recipe links without JavaScript", () => {
  for (const locale of ["en", "fr", "ru"] as const) {
    const html = renderToStaticMarkup(createElement(LandingPage, { catalog: recipeCatalog, locale, page: 1 }));
    assert.match(html, /src="\/cafe-gourmand.webp"/u);
    const tiles = html.split('class="photo-tiles"')[1].split("</div>")[0];
    const latest = html.split('class="latest-track"')[1].split("</div>")[0];
    assert.equal(tiles.match(/<img /gu)?.length, 9);
    assert.equal(new Set(tiles.match(/href="[^"]+"/gu)).size, 9);
    assert.equal(latest.match(/<img /gu)?.length, 10);
    assert.match(html, /class="other-categories"/u);
  }
});

test("catalog pagination does not repeat the discovery panels", () => {
  const html = renderToStaticMarkup(createElement(LandingPage, { catalog: recipeCatalog, locale: "en", page: 2 }));
  assert.doesNotMatch(html, /photo-tiles|latest-track/u);
  assert.match(html, /recipe-search-en/u);
});
