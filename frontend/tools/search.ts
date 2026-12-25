// Thử ô tìm kiếm từ dòng lệnh, đi đúng đường của trang Sản phẩm: tìm, chỉ món còn hàng, sắp mặc định.
//   node tools/search.ts "thịt lợn" "dưa chuột"
// Dùng trong script khác: import { loadCatalog, find } from './tools/search.ts'
import { readFileSync } from 'node:fs';
import { viewProducts } from '../src/app/core/catalog-view.ts';
import type { CatalogProduct } from '../src/app/core/catalog-view.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8'));

/** Danh sách sản phẩm như API trả cho cửa hàng: món đang bán, kèm tên quầy và loại hàng */
export function loadCatalog(): CatalogProduct[] {
  const categories = new Map<string, { name: string; subcategories: { id: string; name: string }[] }>(read('categories').map((c: { id: string }) => [c.id, c]));
  return read('products').filter((p: { active?: boolean }) => p.active !== false).map((p: CatalogProduct) => {
    const c = categories.get(p.category);
    return { ...p, categoryName: c?.name, subcategoryName: c?.subcategories.find(s => s.id === p.subcategory)?.name ?? '' };
  });
}
/** Kết quả khách thấy khi tìm `q` ở trang Sản phẩm, chưa đụng bộ lọc nào. Gợi ý dưới ô tìm kiếm là 6 món đầu của danh sách này. */
export const find = (products: CatalogProduct[], q: string) => viewProducts(products, { q });

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/').split('/').pop()!)) {
  const products = loadCatalog();
  for (const q of process.argv.slice(2)) {
    const r = find(products, q);
    console.log(`"${q}" ${r.items.length} món${r.shownFor ? `, hiện cho "${r.shownFor}"` : ''}: ${r.items.slice(0, 6).map(p => p.name.slice(0, 40)).join(' | ')}`);
  }
}
