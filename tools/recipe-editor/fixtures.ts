import { createAuthoredRecipeDocument } from "../../src/content/authored-recipe";
import { editDuration, editQuantity } from "../../src/content/recipe-editing";
import {
  wordpressRecipeRecordV1Schema,
  type Locale
} from "../../src/content/schema";

// Deliberately synthetic words/IDs/media, never copied from the family corpus.
const words = {
  en: {
    title: "Violet bowl laboratory", fresh: "New pear laboratory",
    category: "Laboratory desserts", categorySlug: "laboratory-desserts",
    category2: "Laboratory bowls", categorySlug2: "laboratory-bowls",
    description: "An imaginary recipe for testing only.",
    apple: "apple", apples: "apples", pear: "pear", pears: "pears",
    group: "Imaginary fruit", method: "Imaginary assembly",
    step: "Arrange the imaginary fruit in the violet bowl.",
    step2: "Observe the drawing without cooking it.",
    equipment: "Imaginary bowl", note: "Not a real recipe.",
    alt: "An explicitly fictional violet bowl illustration",
    salt: "A pinch of imaginary spice", time: "until the imaginary bell",
    unit: "servings"
  },
  fr: {
    title: "Bol violet du laboratoire", fresh: "Nouvelle poire du laboratoire",
    category: "Desserts du laboratoire", categorySlug: "desserts-du-laboratoire",
    category2: "Bols du laboratoire", categorySlug2: "bols-du-laboratoire",
    description: "Une recette imaginaire réservée aux essais.",
    apple: "pomme", apples: "pommes", pear: "poire", pears: "poires",
    group: "Fruits imaginaires", method: "Assemblage imaginaire",
    step: "Disposer les fruits imaginaires dans le bol violet.",
    step2: "Observer le dessin sans le cuisiner.",
    equipment: "Bol imaginaire", note: "Ceci n'est pas une vraie recette.",
    alt: "Illustration explicitement fictive d'un bol violet",
    salt: "Une pincée d'épice imaginaire", time: "jusqu'à la cloche imaginaire",
    unit: "portions"
  },
  ru: {
    title: "Фиолетовая миска лаборатории", fresh: "Новая груша лаборатории",
    category: "Десерты лаборатории", categorySlug: "десерты-лаборатории",
    category2: "Миски лаборатории", categorySlug2: "миски-лаборатории",
    description: "Воображаемый рецепт только для испытаний.",
    apple: "яблоко", apples: "яблоки", pear: "груша", pears: "груши",
    group: "Воображаемые фрукты", method: "Воображаемая сборка",
    step: "Разложить воображаемые фрукты в фиолетовой миске.",
    step2: "Посмотреть на рисунок, не готовя его.",
    equipment: "Воображаемая миска", note: "Это не настоящий рецепт.",
    alt: "Явно вымышленная иллюстрация фиолетовой миски",
    salt: "Щепотка воображаемой пряности", time: "до воображаемого звонка",
    unit: "порции"
  }
} satisfies Record<Locale, Record<string, string>>;

export const fixtureMediaFiles = {
  "/fixture-media/bowl.svg": "bowl.svg",
  "/fixture-media/assembly.svg": "assembly.svg"
} as const;

export function createSyntheticOriginals() {
  return (["en", "fr", "ru"] as const).map((locale, position) => {
    const w = words[locale];
    const recipeId = String(880001 + position);
    const sourceSlug = `laboratory-source-${locale}`;
    const categories = [
      { name: w.category, slug: w.categorySlug, sourceId: "99001", sourceTaxonomyId: String(99011 + position) },
      { name: w.category2, slug: w.categorySlug2, sourceId: "99002", sourceTaxonomyId: String(99021 + position) }
    ].map((category) => ({ scope: "editorial", taxonomy: "category", ...category }));
    return wordpressRecipeRecordV1Schema.parse({
      schemaVersion: 1, kind: "recipe", id: `wordpress:wprm:${recipeId}`,
      locale, translationGroupId: "synthetic-laboratory-translations", slug: `violet-laboratory-${locale}`,
      source: {
        system: "wordpress", postId: null, recipeId, postType: null, plugin: "wprm",
        sourceSlug, createdAt: "2001-02-03T04:05:06Z", modifiedAt: "2002-03-04T05:06:07Z",
        editorialPostId: String(881001 + position), editorialPostType: "post",
        editorialSourceSlug: sourceSlug, editorialCreatedAt: null, editorialModifiedAt: null,
        wprmType: "food", wprmTypePresent: true
      },
      redirectFrom: [`/${locale === "en" ? "" : `${locale}/`}${sourceSlug}/`],
      title: w.title, description: w.description,
      editorial: { content: "<p>Deliberately synthetic hidden editorial text.</p>", excerpt: null },
      taxonomies: [
        { scope: "recipe", taxonomy: "course", sourceId: "99099", sourceTaxonomyId: null,
          name: `Laboratory eyebrow ${locale}`, slug: `laboratory-eyebrow-${locale}` },
        categories[0],
        { scope: "editorial", taxonomy: "post_tag", sourceId: null, sourceTaxonomyId: null,
          name: `Laboratory hidden tag ${locale}`, slug: `laboratory-hidden-tag-${locale}` },
        categories[1]
      ],
      recipe: {
        notes: w.note,
        servings: { raw: locale === "fr" ? "quatre à six portions imaginaires" : `4–6 ${w.unit}`,
          min: 4, max: 6, unit: w.unit, scalable: true },
        ...(locale === "fr" ? {
          equipment: [{ sourceIndex: 17, sourceId: "99201", name: w.equipment, amount: "1", notes: null }],
          nutrition: { calories: { raw: "123 original imaginary kcal", value: 123 },
            servingSize: { raw: "one original imaginary bowl", value: 1 }, servingUnit: "bowl" },
          servingsAdvancedEnabled: false,
          servingsAdvanced: { diameter: 12, height: 3, length: 4, shape: "round", unit: "cm", width: 5 }
        } : locale === "en" ? {
          equipment: null, nutrition: null, servingsAdvancedEnabled: null, servingsAdvanced: null
        } : {}),
        times: {
          prep: { raw: "15 original imaginary minutes", minutes: 15 },
          cook: locale === "fr" ? { raw: "10 original imaginary cooking minutes", minutes: 10 } : editDuration(10, locale),
          rest: { raw: w.time, minutes: locale === "fr" ? 5 : null },
          total: locale === "fr" ? { raw: "30 original imaginary total minutes", minutes: 30 } : null,
          custom: { label: "Imaginary observation", duration: { raw: w.time, minutes: locale === "fr" ? 2 : null } }
        },
        heroMediaId: "synthetic-bowl",
        ingredientGroups: [
          { sourceIndex: 5, name: w.group, items: [
            { sourceIndex: 3, raw: locale === "fr" ? "deux pommes imaginaires" : `2 ${w.apples}`,
              quantity: locale === "fr" ? { raw: "deux", value: 2, unit: null, scalable: true } : editQuantity(2),
              name: w.apple, pluralName: w.apples, notes: null },
            { sourceIndex: 8, raw: `1–2 ${w.pears}`, quantity: editQuantity({ min: 1, max: 2 }),
              name: w.pear, pluralName: w.pears, notes: null },
            { sourceIndex: 11, raw: w.salt, quantity: null, name: w.salt, notes: null }
          ] },
          { sourceIndex: 19, name: null, items: [
            { sourceIndex: 23, raw: w.salt,
              quantity: { raw: "a little", unit: null, scalable: false }, name: w.salt, notes: null }
          ] }
        ],
        instructionGroups: [
          { sourceIndex: 9, name: w.method, steps: [
            { sourceIndex: 7, text: w.step, mediaId: "synthetic-assembly" },
            { sourceIndex: 12, text: w.step2, mediaId: null }
          ] },
          { sourceIndex: 27, name: null, steps: [{ sourceIndex: 29, text: w.step2, mediaId: null }] }
        ]
      },
      media: [
        { id: "synthetic-bowl", sourceId: null, path: "/fixture-media/bowl.svg",
          alt: w.alt, width: 160, height: 120 },
        { id: "synthetic-assembly", sourceId: null, path: "/fixture-media/assembly.svg",
          alt: w.alt, width: 160, height: 120 }
      ],
      seo: { title: `Synthetic hidden SEO ${locale}`, description: null }
    });
  });
}

export function createSyntheticAuthored() {
  return (["en", "fr", "ru"] as const).map((locale, position) => {
    const w = words[locale];
    return createAuthoredRecipeDocument({
      locale, slug: `new-pear-laboratory-${locale}`, title: w.fresh,
      description: w.description, publishedAt: null, modifiedAt: null,
      categories: [{ name: w.category, slug: w.categorySlug }],
      recipe: {
        notes: null, servings: editQuantity(2, w.unit),
        equipment: [], servingsAdvanced: null,
        times: { prep: editDuration(5, locale), cook: null, rest: null, total: null, custom: null },
        ingredientGroups: [{ displayIndex: 0, name: null, items: [
          { displayIndex: 0, raw: `2 ${w.pears}`, quantity: editQuantity(2),
            name: w.pear, pluralName: w.pears, notes: null }
        ] }],
        instructionGroups: [{ displayIndex: 0, name: null, steps: [{ displayIndex: 0, text: w.step2 }] }]
      },
      seo: null
    }, `00000000-0000-4000-8000-00000000000${position + 1}`, "2003-04-05T06:07:08Z");
  });
}
