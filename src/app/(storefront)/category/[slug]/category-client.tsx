"use client";

import { notFound } from "next/navigation";
import { CatalogView } from "@/components/catalog/catalog-view";
import { visibleProducts } from "@/lib/catalog";
import { useDemo } from "@/lib/store";
import type { Category, Product } from "@/lib/types";

export function CategoryPageClient({
  initialCategory,
  initialProducts,
}: {
  initialCategory: Category;
  initialProducts: Product[];
}) {
  const { state } = useDemo();

  const slug = initialCategory.slug;
  const stateCategory = state.categories.find((item) => item.slug === slug);
  const category = stateCategory ?? initialCategory;

  // Restricted departments stay out of every public surface.
  if (!category || category.restricted) notFound();

  const stateProducts = visibleProducts(state.products).filter(
    (product) => product.categorySlug === category.slug,
  );
  const products =
    state.dataScope === "test" || stateProducts.length
      ? stateProducts
      : initialProducts;

  return (
    <CatalogView
      crumbs={[
        { href: "/", label: "Home" },
        { href: "/categories", label: "Departments" },
        { label: category.name },
      ]}
      eyebrow={category.name}
      title={category.title}
      description={category.description}
      products={products}
      serverQuery={{ department: category.slug }}
      emptyTitle={`No ${category.name.toLowerCase()} products published yet`}
      emptyMessage="This department is being stocked. Send a sourcing request and Paydan's team will find a supplier for the exact item you need."
    />
  );
}
