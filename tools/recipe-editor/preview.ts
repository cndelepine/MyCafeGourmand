import { z } from "zod";
import { quantitySchema } from "../../src/content/schema";
import { formatIngredient, formatQuantity } from "../../src/lib/scale-quantity";

const modelSchema = z.strictObject({
  servings: quantitySchema.nullable(),
  ingredientGroups: z.array(z.strictObject({
    name: z.string().nullable(), sourceIndex: z.number(),
    items: z.array(z.strictObject({
      sourceIndex: z.number(), raw: z.string(), quantity: quantitySchema.nullable(),
      name: z.string(), pluralName: z.string().optional(), notes: z.string().nullable()
    }))
  }))
});
const element = document.getElementById("preview-model");
if (element?.textContent === undefined || element?.textContent === null) {
  throw new Error("The shared preview scaling data is missing.");
}
const input: unknown = JSON.parse(element.textContent);
const model = modelSchema.parse(input);
const buttons = document.querySelectorAll<HTMLButtonElement>(".serving-controls button");
for (const button of buttons) {
  button.addEventListener("click", () => {
    const factor = button.textContent === "1x" ? 1 : button.textContent === "2x" ? 2 : button.textContent === "3x" ? 3 : null;
    if (factor === null) {
      throw new Error("The shared preview has an unknown scaling control.");
    }
    for (const other of buttons) {
      other.setAttribute("aria-pressed", String(other === button));
    }
    const servings = document.querySelector(".details > div:first-child dd");
    if (servings !== null && model.servings !== null) {
      servings.textContent = formatQuantity(model.servings, factor);
    }
    const groups = document.querySelectorAll(".ingredient-group");
    model.ingredientGroups.forEach((group, position) => {
      const items = groups[position]?.querySelectorAll("li");
      if (items === undefined || items.length !== group.items.length) {
        throw new Error("Shared preview ingredient DOM does not match its exact model.");
      }
      group.items.forEach((item, itemPosition) => {
        items[itemPosition]!.textContent = formatIngredient(item, factor);
      });
    });
  });
}
for (const link of document.querySelectorAll<HTMLAnchorElement>("a")) {
  link.addEventListener("click", (event) => {
    const href = link.getAttribute("href");
    if (href !== null && !href.startsWith("#")) {
      event.preventDefault();
      window.parent.postMessage({ kind: "local-preview-navigation", path: href }, window.location.origin);
    }
  });
}
