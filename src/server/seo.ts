import "server-only";

import type { Category, Product } from "@/lib/types";
import { toPublicProduct } from "@/lib/catalog-dto";
import { database } from "./db";
import { fixturePublicSnapshot } from "./snapshot";

export type SeoProduct = {
  product: ReturnType<typeof toPublicProduct>;
  category: Category;
  seoTitle?: string;
  seoDescription?: string;
  rating: { count: number; average: number };
};

export async function seoProductBySlug(
  slug: string,
): Promise<SeoProduct | null> {
  if (!process.env.DATABASE_URL) {
    const state = await fixturePublicSnapshot();
    const product = state.products.find((item) => item.slug === slug);
    const category = product
      ? state.categories.find((item) => item.slug === product.categorySlug)
      : undefined;
    return product && category
      ? {
          product: toPublicProduct(product),
          category,
          seoTitle: product.seoTitle,
          seoDescription: product.seoDescription,
          rating: { count: product.reviewCount, average: product.rating },
        }
      : null;
  }
  const result = await database().query(
    `SELECT p.data AS product, c.data AS category
     FROM commerce_record p
     JOIN commerce_record c
       ON c.kind='categories' AND c.id=p.data->>'categorySlug'
     WHERE p.kind='products'
       AND p.data->>'slug'=$1
       AND p.data->>'status'='published'
       AND NOT COALESCE((p.data->>'restricted')::boolean,false)
       AND COALESCE((c.data->>'active')::boolean,true)
       AND NOT COALESCE((c.data->>'restricted')::boolean,false)
     LIMIT 1`,
    [slug],
  );
  if (!result.rows[0]) return null;
  const product = result.rows[0].product as Product;
  return {
    product: toPublicProduct(product),
    category: result.rows[0].category as Category,
    seoTitle: product.seoTitle,
    seoDescription: product.seoDescription,
    rating: {
      count: Number(product.reviewCount || 0),
      average: Number(product.rating || 0),
    },
  };
}

export async function seoCategoryBySlug(slug: string) {
  if (!process.env.DATABASE_URL) {
    const state = await fixturePublicSnapshot();
    const category = state.categories.find((item) => item.slug === slug);
    return category
      ? {
          category,
          products: state.products
            .filter((item) => item.categorySlug === slug)
            .slice(0, 24)
            .map(toPublicProduct),
        }
      : null;
  }
  const categoryResult = await database().query(
    `SELECT data FROM commerce_record
     WHERE kind='categories' AND id=$1
       AND COALESCE((data->>'active')::boolean,true)
       AND NOT COALESCE((data->>'restricted')::boolean,false)
     LIMIT 1`,
    [slug],
  );
  if (!categoryResult.rows[0]) return null;
  const products = await database().query(
    `SELECT data FROM commerce_record
     WHERE kind='products'
       AND data->>'categorySlug'=$1
       AND data->>'status'='published'
       AND NOT COALESCE((data->>'restricted')::boolean,false)
     ORDER BY COALESCE((data->>'featured')::boolean,false) DESC,
       updated_at DESC
     LIMIT 24`,
    [slug],
  );
  return {
    category: categoryResult.rows[0].data as Category,
    products: products.rows.map((row) => toPublicProduct(row.data as Product)),
  };
}

/** Complete public catalogue for XML discovery, without merchandising limits. */
export async function seoSitemapEntries() {
  if (!process.env.DATABASE_URL) {
    const state = await fixturePublicSnapshot();
    return { categories: state.categories, products: state.products };
  }
  const [categories, products] = await Promise.all([
    database().query(
      `SELECT data FROM commerce_record
       WHERE kind='categories'
         AND COALESCE((data->>'active')::boolean,true)
         AND NOT COALESCE((data->>'restricted')::boolean,false)
       ORDER BY COALESCE((data->>'order')::int,0)`,
    ),
    database().query(
      `SELECT p.data FROM commerce_record p
       JOIN commerce_record c
         ON c.kind='categories' AND c.id=p.data->>'categorySlug'
       WHERE p.kind='products'
         AND p.data->>'status'='published'
         AND NOT COALESCE((p.data->>'restricted')::boolean,false)
         AND COALESCE((c.data->>'active')::boolean,true)
         AND NOT COALESCE((c.data->>'restricted')::boolean,false)
       ORDER BY p.updated_at DESC`,
    ),
  ]);
  return {
    categories: categories.rows.map((row) => row.data as Category),
    products: products.rows.map((row) => row.data as Product),
  };
}
