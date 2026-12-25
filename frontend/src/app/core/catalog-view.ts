import { searchProducts } from './search.ts';
import type { SearchableProduct } from './search.ts';

export type SortKey = 'rel' | 'pop' | 'new' | 'asc' | 'desc' | 'off';
export interface CatalogProduct extends SearchableProduct { price: number; sale_price: number; stock: number; subcategory?: string; }
export interface CatalogQuery { q?: string; category?: string; sub?: string; price?: string; sale?: boolean; inStock?: boolean; sort?: SortKey; }

export const sellPrice = (p: CatalogProduct): number => p.sale_price > 0 && p.sale_price < p.price ? p.sale_price : p.price;
export const discount = (p: CatalogProduct): number => p.sale_price > 0 && p.sale_price < p.price ? Math.round((1 - p.sale_price / p.price) * 100) : 0;
/** Có từ khóa thì xếp theo độ khớp, không thì món bán chạy đứng trước */
export const defaultSort = (q?: string): SortKey => (q ? 'rel' : 'pop');

/**
 * Danh sách ở trang Sản phẩm: tìm, lọc, sắp xếp. Trang và test cùng gọi hàm này nên số đo tìm kiếm là đúng thứ khách thấy.
 * `from`: danh sách đã xếp sẵn (Món đã mua), thay cho việc tìm.
 */
export function viewProducts<T extends CatalogProduct>(products: readonly T[], query: CatalogQuery, from?: readonly T[]): { items: T[]; shownFor?: string } {
  const found = from ? { items: [...from] } : query.q ? searchProducts(products, query.q) : { items: [...products] };
  const [low, high] = query.price ? query.price.split('-').map(Number) : [0, Infinity];
  const items = found.items.filter(p =>
    (!query.category || p.category === query.category) && (!query.sub || p.subcategory === query.sub)
    && sellPrice(p) >= low && sellPrice(p) < high && (!query.sale || discount(p) > 0) && (query.inStock === false || p.stock > 0));
  const by: Record<SortKey, ((a: T, b: T) => number) | null> = {
    rel: null, pop: from ? null : (a, b) => b.sold_count - a.sold_count, new: (a, b) => b.id.localeCompare(a.id),
    asc: (a, b) => sellPrice(a) - sellPrice(b), desc: (a, b) => sellPrice(b) - sellPrice(a), off: (a, b) => discount(b) - discount(a)
  };
  const order = by[query.sort ?? defaultSort(query.q)];
  return { ...found, items: order ? items.sort(order) : items };
}
/** Gợi ý ngay dưới ô tìm kiếm: cùng thứ tự với trang kết quả */
export const suggestProducts = <T extends CatalogProduct>(products: readonly T[], q: string) => viewProducts(products, { q });
