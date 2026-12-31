import Image from "next/image";
import Link from "next/link";
import type { RecipeCategory } from "@/content/categories";
import type { Locale, RecipeRecord } from "@/content/schema";
import { getCategoryPath, getRecipePath } from "@/lib/recipe-routes";
import { resolveRecipeMediaUrl } from "@/lib/recipe-media";
import { getLandingCopy } from "@/lib/site";
import { LatestRecipes } from "./latest-recipes";

// Editorial taxonomy IDs and preferred photo translation groups, in display order.
const tiles = [
  { en: "7", fr: "84", ru: "86", photo: "12795" },
  { en: "96", fr: "98", ru: "94", photo: "7528" },
  { en: "92", fr: "90", ru: "88", photo: "1115" },
  { en: "102", fr: "104", ru: "100", photo: "6282" },
  { en: "74", fr: "78", ru: "82", photo: "26338" },
  { en: "112", fr: "114", ru: "116", photo: "420" },
  { en: "722", fr: "726", ru: "728", photo: "12856" },
  { en: "25336", fr: "25340", ru: "25338", photo: "4254" },
  { en: "17355", fr: "17353", ru: "17357", photo: "10065" }
];

export function featuredCategories(categories: readonly RecipeCategory[], locale: Locale) {
  return tiles.flatMap((tile) => {
    const category = categories.find((c) => c.sourceTaxonomyId === tile[locale]);
    return category ? [{ category, tile, name: tile.en === "722" ? "Café Gourmand" : category.name }] : [];
  });
}

export const allRecipes = { en: "All recipes", fr: "Toutes les recettes", ru: "Все рецепты" };

function photo(recipe: RecipeRecord) {
  return recipe.media.find((asset) => asset.id === recipe.recipe.heroMediaId);
}

function published({ source }: RecipeRecord) {
  const date = source.system === "wordpress" ? source.editorialCreatedAt ?? source.createdAt
    : source.system === "authored" ? source.createdAt : null;
  return date ? Date.parse(date) : 0;
}

export function HomeDiscovery({ recipes, categories, locale }: {
  recipes: readonly RecipeRecord[];
  categories: readonly RecipeCategory[];
  locale: Locale;
}) {
  const copy = getLandingCopy(locale);
  const recent = recipes.filter((recipe) => photo(recipe))
    .sort((a, b) => published(b) - published(a)).slice(0, 10);
  const extra = categories.filter((c) => !tiles.some((tile) => tile[locale] === c.sourceTaxonomyId));
  return (
    <div className="discovery">
      {recent.length > 0 && (
        <LatestRecipes locale={locale}>
          {recent.map((recipe) => {
            const hero = photo(recipe);
            return hero && (
              <Link key={recipe.id} href={getRecipePath(recipe)}>
                <Image src={resolveRecipeMediaUrl(hero.path)} alt="" width={640} height={410} />
                {recipe.title}
              </Link>
            );
          })}
        </LatestRecipes>
      )}
      <h2 id="categories">{copy.categoryDirectoryEyebrow}</h2>
      <div className="photo-tiles">
        {featuredCategories(categories, locale).map(({ category, tile, name }) => {
          const recipe = category.recipes.find((r) =>
            r.translationGroupId === "wordpress:post-translations:" + tile.photo && photo(r))
            ?? category.recipes.find((r) => photo(r));
          const hero = recipe && photo(recipe);
          return (
            <Link key={category.identity} href={getCategoryPath(category)}>
              {hero && <Image src={resolveRecipeMediaUrl(hero.path)} alt="" width={640} height={320} />}
              <span>{name}</span>
            </Link>
          );
        })}
      </div>
      {extra.length > 0 && (
        <details className="other-categories">
          <summary>{{ en: "More archives", fr: "Autres archives", ru: "Другие архивы" }[locale]}</summary>
          {extra.map((c) => (
            <Link key={c.identity} href={getCategoryPath(c)}>
              {c.name} · {copy.categoryRecipeCount(c.recipes.length)}
            </Link>
          ))}
        </details>
      )}
      <a className="browse-all" href="#recipes">{allRecipes[locale]} →</a>
    </div>
  );
}
