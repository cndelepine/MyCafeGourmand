import { HomeDiscovery, allRecipes, featuredCategories } from "./home-discovery";
import { getCategoryCatalog } from "@/content/categories";
import type { Locale, RecipeRecord } from "@/content/schema";
import { getPageCount, getPaginationPage } from "@/lib/pagination";
import { createRecipeCatalogEntries } from "@/lib/recipe-catalog-data";
import {
  getCategoryPath,
  getLandingPagePath,
  getRecipesByLocale
} from "@/lib/recipe-routes";
import { getLandingCopy } from "@/lib/site";
import { Pagination } from "./pagination";
import { RecipeCatalog } from "./recipe-catalog";
import { SiteHeader } from "./site-header";

type LandingPageProps = {
  readonly catalog: readonly RecipeRecord[];
  readonly locale: Locale;
  readonly page: number;
};

export function LandingPage({ catalog, locale, page }: LandingPageProps) {
  const copy = getLandingCopy(locale);
  const localeRecipes = getRecipesByLocale(locale, catalog);
  const pagination = getPaginationPage(localeRecipes, page);
  if (pagination === undefined && !(page === 1 && localeRecipes.length === 0)) {
    throw new Error(`Invalid landing page ${page} for locale "${locale}".`);
  }
  const categories = getCategoryCatalog(catalog);
  const localeCategories = categories.filter((category) => category.locale === locale);
  const visibleRecipes = pagination?.items ?? [];
  const totalPages = pagination?.totalPages ?? getPageCount(localeRecipes.length);

  return (
    <>
      <SiteHeader locale={locale} page="landing" menu={featuredCategories(localeCategories, locale)
        .map(({ category, name }) => ({ name, path: getCategoryPath(category) }))} />
      <main lang={locale}>
        <RecipeCatalog
          labels={{
            clearSearch: copy.clearSearch,
            emptyCatalog: copy.emptyCatalog,
            loadingSearch: copy.loadingSearch,
            noSearchResults: copy.noSearchResults,
            searchLabel: copy.searchLabel,
            searchPlaceholder: copy.searchPlaceholder,
            searchResults: copy.searchResults,
            searchUnavailable: copy.searchUnavailable,
            viewRecipe: copy.viewRecipe
          }}
          locale={locale}
          recipes={createRecipeCatalogEntries(visibleRecipes, categories)}
          searchIndexPath={`/_search/${locale}.json`}
          slogan={copy.title}
          heading={allRecipes[locale]}
          discovery={page === 1 ? (
            <HomeDiscovery categories={localeCategories} recipes={localeRecipes} locale={locale} />
          ) : null}
          pagination={(
            <Pagination
              currentPage={page}
              getPagePath={(targetPage) => getLandingPagePath(locale, targetPage)}
              labels={{
                currentPage: copy.currentPage,
                navigation: copy.paginationNavigation,
                next: copy.nextPage,
                previous: copy.previousPage
              }}
              totalPages={totalPages}
            />
          )}
        />
      </main>
      <footer lang={locale}>{copy.footer}</footer>
    </>
  );
}
