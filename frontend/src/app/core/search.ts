/**
 * Tìm sản phẩm bằng tiếng Việt. Hàm thuần, chạy trên máy khách vì cả danh sách sản phẩm đã tải sẵn, không gọi thêm server.
 *
 * Cách làm, dừng ở bước đầu tiên có kết quả:
 *  1. So từng từ với tên, thương hiệu và loại hàng. Gõ có dấu thì phải đúng dấu ("trứng" không ra "Trung Nguyên"),
 *     gõ không dấu thì bỏ dấu để so. Từ cuối được khớp phần đầu vì khách có thể đang gõ dở.
 *     Kèm tên gọi khác vùng miền (dưa chuột, dưa leo) và chữ viết dính hoặc tách ("cachua", "st 25").
 *  2. Bỏ các từ đệm như "quả", "mua", "tươi" rồi so lại.
 *  3. Gõ sai dấu: so bỏ dấu.
 *  4. Gõ sai một, hai ký tự: sửa theo các từ có trong tên sản phẩm.
 *  5. Vẫn không ra gì mà câu có từ chỉ cách nấu ("thịt bò xào"): tìm phần đứng trước từ đó, vì cửa hàng bán nguyên liệu
 *     chứ không bán món đã nấu. Chỉ một danh sách từ ngắn, không bỏ từ tùy ý: "khoai lang" không được thành "khoai".
 * Bước 3, 4 và 5 luôn kèm `shownFor` để giao diện ghi rõ đang hiện kết quả cho từ nào.
 * Trong mỗi bước, món chỉ nhắc tới từ khóa ở cuối tên (mì vị tôm khi tìm "tôm") bị loại chứ không chỉ xếp sau,
 * nếu không thì sắp theo giá sẽ đưa chúng lên đầu.
 */
export interface SearchableProduct {
  id: string; name: string; brand?: string; category: string; categoryName?: string; subcategoryName?: string; sold_count: number;
}
export interface SearchResult<T> {
  items: T[];
  /** Từ khóa đã hiểu lại (sửa lỗi gõ, sai dấu, tên gọi khác). Trống khi khớp đúng những gì khách gõ */
  shownFor?: string;
}

/** Tên gọi khác → tên đang dùng trên kệ. Một chiều: món mang tên gốc vẫn được tìm theo tên gốc. */
export const SYNONYMS: readonly (readonly [string, string])[] = [
  ['lợn', 'heo'], ['thịt lợn', 'thịt heo'], ['ba chỉ', 'ba rọi'], ['thịt ba chỉ', 'ba rọi'], ['giò heo', 'chân giò'], ['giò lợn', 'chân giò'], ['thịt băm', 'thịt xay'], ['thịt bằm', 'thịt xay'],
  ['hột gà', 'trứng gà'], ['hột vịt', 'trứng vịt'], ['đậu phụ', 'đậu hũ'], ['tàu hũ', 'đậu hũ'], ['đậu tương', 'đậu nành'], ['đỗ tương', 'đậu nành'],
  ['dưa chuột', 'dưa leo'], ['mướp đắng', 'khổ qua'], ['bí ngô', 'bí đỏ'], ['súp lơ', 'bông cải'], ['hành hoa', 'hành lá'], ['hành củ', 'hành tím'], ['rau mùi', 'ngò rí'], ['mùi ta', 'ngò rí'],
  ['ngô', 'bắp'], ['bột ngô', 'bột bắp'], ['bột sắn', 'bột năng'], ['mì chính', 'bột ngọt'], ['xì dầu', 'nước tương'], ['nước lọc', 'nước tinh khiết'], ['nước suối', 'nước khoáng'],
  ['mì tôm', 'mì ăn liền'], ['mì gói', 'mì ăn liền'], ['cafe', 'cà phê'], ['cà fê', 'cà phê'], ['coffee', 'cà phê'], ['bim bim', 'snack'], ['chocolate', 'socola'], ['sô cô la', 'socola'], ['phô mát', 'phô mai'], ['yaourt', 'sữa chua'], ['yogurt', 'sữa chua']
];
/** Đơn vị, quy cách và từ đệm: không giúp phân biệt món, bỏ được khi so cả câu không ra gì */
const UNITS = new Set(['combo', 'thùng', 'lốc', 'gói', 'túi', 'hộp', 'chai', 'lon', 'ly', 'cây', 'bịch', 'bình', 'vỉ', 'khay', 'hũ', 'can', 'kg', 'ký', 'gram', 'gr', 'g', 'ml', 'lít']);
const FILLERS = new Set([...UNITS, 'quả', 'trái', 'củ', 'con', 'loại', 'mua', 'bán', 'giá', 'rẻ', 'tươi', 'ngon', 'sạch', 'các']);

/** Từ chỉ cách nấu: khách gõ tên món ăn, phần đứng trước là nguyên liệu */
const COOKING = ['rang', 'xào', 'kho'];
/** Từ tả thêm mà tên trên kệ không ghi: "thịt nạc xay" bán dưới tên "thịt heo xay" */
const EXTRA = ['nạc'];

const TONES = /[\u0300\u0301\u0303\u0309\u0323]/g;
export const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
/** Dạng so sánh có dấu: dấu thanh dồn về cuối để "hoà" bằng "hòa"; "mỳ" bằng "mì" */
function canon(s: string): string {
  const d = s.toLowerCase().normalize('NFD'), tone = (d.match(TONES) ?? []).join('');
  return d.replace(TONES, '').replace(/^([^aeiouy\u0300-\u036f]+)y$/, '$1i') + tone;
}
const foldWord = (s: string): string => fold(s).replace(/^([^aeiouy]+)y$/, '$1i');
const split = (s: string): string[] => s.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

interface Word { raw: string; canon: string; fold: string; unit: boolean; }
interface Term extends Word { marked: boolean; }
const word = (raw: string): Word => ({ raw, canon: canon(raw), fold: foldWord(raw), unit: UNITS.has(raw) || /^\d/.test(raw) });
const term = (raw: string): Term => ({ ...word(raw), marked: canon(raw) !== foldWord(raw) });
interface Entry<T> { p: T; words: Word[]; head: number; brand: Word[]; aisle: Word[]; category: Word[][]; bulk: boolean; }
interface Index<T> { entries: Entry<T>[]; vocab: Map<string, Word[]>; }

/** "Gia vị - Nước sốt": tìm cả tên hoặc "gia vị" đều ra cả quầy. Phần một chữ thì không, vì "trứng" không phải là cả quầy "Sữa - Trứng". */
const aisleNames = (name: string): string[] => [name, ...name.split(/ - | & /).filter(n => n.trim().includes(' '))];

const cache = new WeakMap<readonly SearchableProduct[], Index<SearchableProduct>>();
function indexOf<T extends SearchableProduct>(products: readonly T[]): Index<T> {
  const hit = cache.get(products) as Index<T> | undefined;
  if (hit) return hit;
  const vocab = new Map<string, Word[]>();
  const learn = (w: Word) => { const same = vocab.get(w.fold); if (!same) vocab.set(w.fold, [w]); else if (!same.some(x => x.canon === w.canon)) same.push(w); };
  const entries = products.map(p => {
    const words = split(p.name).map(word), brand = split(p.brand ?? '').map(word), aisle = split(p.subcategoryName ?? '').map(word);
    // "2 thùng 24 lon bia": tên món bắt đầu từ "bia", bỏ qua phần quy cách đứng trước.
    let head = 0;
    while (head < words.length - 1 && words[head].unit) head++;
    [...words, ...brand].forEach(w => { if (!w.unit) learn(w); });
    return { p, words, head, brand, aisle, category: aisleNames(p.categoryName ?? '').map(n => split(n).map(word)), bulk: head > 1 };
  });
  const index: Index<T> = { entries, vocab };
  cache.set(products, index as unknown as Index<SearchableProduct>);
  return index;
}

type Mode = 'exact' | 'prefix' | 'loose';
function same(t: Term, w: Word, mode: Mode): boolean {
  if (t.marked ? t.canon === w.canon : t.fold === w.fold) return true;
  if (mode === 'prefix') return t.marked ? w.raw.startsWith(t.raw) : w.fold.startsWith(t.fold);
  // Sai dấu: bỏ qua từ chỉ quy cách, để "dầu gội" không thành "dầu ... gói".
  return mode === 'loose' && t.fold === w.fold && !w.unit;
}

interface Hit<T> { p: T; quality: number; rank: number; words: string[]; phrase: boolean; }
/** Mọi từ khách gõ phải có trong món. `quality` dùng để loại món nhắc tới từ khóa cho có, `rank` dùng để xếp hạng. */
function match<T extends SearchableProduct>(e: Entry<T>, terms: Term[], mode: Mode): Hit<T> | null {
  let points = 0, first = Infinity, viaAisle = false;
  const at: number[] = [], words: string[] = [];
  for (const [i, t] of terms.entries()) {
    const how: Mode = mode === 'prefix' && i < terms.length - 1 ? 'exact' : mode;
    let pos = e.words.findIndex((w, k) => (k >= e.head || !w.unit) && same(t, w, how));
    if (pos < 0) pos = e.words.findIndex(w => same(t, w, how));
    if (pos >= 0) {
      const exact = same(t, e.words[pos], 'exact');
      points += exact ? 10 : mode === 'prefix' ? 7 : 6;
      first = Math.min(first, Math.max(0, pos - e.head)); at.push(pos); words.push(e.words[pos].raw);
      continue;
    }
    // Viết dính: "cachua", "khoaitay" so với hai từ liền nhau trong tên
    const joined = t.fold.length > 3 ? e.words.findIndex((w, k) => k + 1 < e.words.length && w.fold + e.words[k + 1].fold === t.fold) : -1;
    if (joined >= 0) { points += 9; first = Math.min(first, Math.max(0, joined - e.head)); at.push(joined); words.push(`${e.words[joined].raw} ${e.words[joined + 1].raw}`); continue; }
    const brand = e.brand.find(w => same(t, w, how));
    if (brand) { points += 8; first = Math.min(first, 1); words.push(brand.raw); continue; }
    // "thịt" trong "thịt heo" lấy từ loại hàng của "Ba rọi heo"; phải có ít nhất một từ khác nằm trong tên.
    const aisle = mode === 'exact' ? e.aisle.find(w => same(t, w, 'exact')) : undefined;
    if (aisle) { points += 8; viaAisle = true; words.push(aisle.raw); continue; }
    return null;
  }
  if (!at.length && first === Infinity) return null;
  const quality = points / terms.length + (viaAisle ? 5 : [5, 3, 1][first] ?? 0);
  const phrase = terms.length > 1 && at.length === terms.length && at.every((pos, i) => !i || pos === at[i - 1] + 1);
  const ofKind = terms.some(t => e.aisle.some(w => same(t, w, 'exact'))) ? 1 : 0; // "gà": ức gà (loại Thịt gà) trước trứng gà
  return { p: e.p, quality, rank: quality + ofKind + (phrase ? 3 : 0) + (phrase && first === 0 ? 3 : 0) - (e.bulk ? 1.5 : 0), words, phrase };
}

function run<T extends SearchableProduct>(ix: Index<T>, terms: Term[], mode: Mode): Hit<T>[] {
  const phrase = terms.map(t => t.canon).join(' '), folded = terms.map(t => t.fold).join(' '), plain = terms.every(t => !t.marked);
  // Khách gõ đúng tên một loại hàng ("cá", "trứng", "thịt gà"): lấy cả loại đó, món ngoài loại chỉ giữ khi tên bắt đầu bằng từ khóa.
  const named = (words: Word[]) => words.length > 0 && (plain ? words.map(w => w.fold).join(' ') === folded : words.map(w => w.canon).join(' ') === phrase);
  // Xét loại hàng trước, rồi mới tới tên quầy ("hải sản", "đồ uống").
  const level = mode !== 'exact' ? null : ix.entries.some(e => named(e.aisle)) ? 'aisle' : ix.entries.some(e => e.category.some(named)) ? 'category' : null;
  const isAisle = (e: Entry<T>) => level === 'aisle' ? named(e.aisle) : level === 'category' && e.category.some(named);
  const aisleQuery = level !== null;
  const hits: Hit<T>[] = [];
  for (const e of ix.entries) {
    const hit = match(e, terms, mode), inAisle = aisleQuery && isAisle(e);
    if (inAisle) hits.push(hit ? { ...hit, quality: Math.max(hit.quality, 15) } : { p: e.p, quality: 15, rank: 12, words: [], phrase: false });
    else if (hit && (!aisleQuery || hit.quality >= 15)) hits.push(hit);
  }
  const best = Math.max(0, ...hits.map(h => h.quality));
  return hits.filter(h => h.quality >= best * 0.75);
}

/** Các cách hiểu khác của câu: tên gọi vùng miền, "st 25" thành "st25" */
function variants(text: string, ix: Index<SearchableProduct>): { list: string[]; replacesOwn: boolean } {
  const words = split(text), out = new Set<string>();
  let replacesOwn = false; // "mì gói": chữ "gói" có ở tên của hầu hết món, nên chỉ giữ món có đúng cụm đó
  const marked = words.some(w => term(w).marked);
  for (const [from, to] of SYNONYMS) {
    const f = from.split(' '), at = words.findIndex((_, i) => f.every((w, k) => words[i + k] !== undefined && (marked ? canon(words[i + k]) === canon(w) : foldWord(words[i + k]) === foldWord(w))));
    if (at >= 0) { out.add([...words.slice(0, at), to, ...words.slice(at + f.length)].join(' ')); replacesOwn ||= f.some(w => UNITS.has(w)); }
  }
  words.forEach((w, i) => { const j = w + (words[i + 1] ?? ''); if (words[i + 1] && /\d/.test(j) && ix.vocab.has(fold(j))) out.add([...words.slice(0, i), j, ...words.slice(i + 2)].join(' ')); });
  return { list: [...out], replacesOwn };
}

/** Số lần sửa giữa hai từ (thêm, bớt, đổi, đảo hai ký tự liền nhau) */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
const swapped = (a: string, b: string): boolean => a.length === b.length && a !== b && [...a].sort().join('') === [...b].sort().join('') && distance(a, b) === 1;

/** Từ có thể khách định gõ. Từ ngắn dễ sửa nhầm sang món khác ("bưởi" thành "muối") nên siết chặt. */
function corrections(t: Term, ix: Index<SearchableProduct>, alone: boolean, othersKnown: boolean): Word[] {
  const n = t.fold.length;
  if (t.unit || n < 3 || (alone && n < 5)) return [];
  const limit = n >= 8 ? 2 : 1, out: Word[] = [];
  for (const [f, words] of ix.vocab) {
    if (f[0] !== t.fold[0] || Math.abs(f.length - n) > limit || f.length < 2) continue;
    if (n < 5 && !othersKnown && !swapped(t.fold, f)) continue;
    if (distance(t.fold, f) <= limit) out.push(...words);
  }
  return out;
}

const sorted = <T extends SearchableProduct>(hits: Hit<T>[]): T[] => [...hits].sort((a, b) => b.rank - a.rank || b.p.sold_count - a.p.sold_count || a.p.id.localeCompare(b.p.id)).map(h => h.p);

/** Bỏ phần nấu nướng hoặc từ tả thêm trong câu. null nếu câu không có gì để bỏ. */
function withoutCooking(query: string): string | null {
  const words = split(query), marked = words.some(w => term(w).marked);
  const is = (w: string, list: string[]) => list.some(x => marked ? canon(w) === canon(x) : foldWord(w) === foldWord(x));
  const at = words.findIndex((w, i) => i > 0 && is(w, COOKING));
  const kept = (at > 0 ? words.slice(0, at) : words).filter(w => !is(w, EXTRA));
  if (!kept.length || kept.length === words.length) return null;
  // "thịt kho tàu", "thịt rang": trong tên món ăn, "thịt" không nói gì thêm là thịt heo.
  if (kept.length === 1 && at > 0 && is(kept[0], ['thịt'])) return `${kept[0]} heo`;
  return kept.join(' ');
}

export function searchProducts<T extends SearchableProduct>(products: readonly T[], query: string): SearchResult<T> {
  const found = searchWords(products, query), shorter = found.items.length ? null : withoutCooking(query);
  if (!shorter) return found;
  const again = searchWords(products, shorter);
  // Đã bỏ bớt từ rồi thì không đoán thêm lỗi gõ nữa.
  return again.items.length && !again.shownFor ? { ...again, shownFor: shorter } : found;
}

function searchWords<T extends SearchableProduct>(products: readonly T[], query: string): SearchResult<T> {
  const ix = indexOf(products), text = split(query).join(' ');
  if (!text) return { items: [] };
  const terms = split(text).map(term), short = terms.filter(t => !FILLERS.has(t.raw) && !/^\d+$/.test(t.raw));

  for (const [i, list] of [terms, ...(short.length && short.length < terms.length ? [short] : [])].entries()) {
    const alt = variants(list.map(t => t.raw).join(' '), ix as unknown as Index<SearchableProduct>);
    const own = run(ix, list, 'exact').filter(h => !alt.replacesOwn || h.phrase);
    // Tên gọi khác được cộng thêm chứ không thay thế, nên món mang đúng tên khách gõ không bị mất.
    const others = alt.list.map(v => ({ v, hits: run(ix, split(v).map(term), 'exact') })).filter(x => x.hits.length);
    if (own.length || others.length) {
      const all = new Map<string, Hit<T>>();
      for (const h of [...own, ...others.flatMap(x => x.hits.map(h => ({ ...h, rank: h.rank * 0.97 })))]) if (!all.has(h.p.id) || all.get(h.p.id)!.rank < h.rank) all.set(h.p.id, h);
      return { items: sorted([...all.values()]), ...(own.length ? {} : { shownFor: others[0].v }) };
    }
    const typing = i === 0 || list.at(-1) === terms.at(-1) ? run(ix, list, 'prefix') : [];
    if (typing.length) return { items: sorted(typing) };
  }

  const list = short.length ? short : terms;
  // Sai dấu. Một từ rất ngắn thì bỏ dấu ra quá nhiều nghĩa ("tã" thành "ta") nên không đoán.
  if (list.length > 1 || list[0].fold.length > 3) {
    const loose = run(ix, list, 'loose').sort((a, b) => b.rank - a.rank);
    if (loose.length) return { items: sorted(loose), shownFor: loose[0].words.join(' ') };
  }

  // Trong câu có gõ dấu thì từ không dấu cũng là gõ đúng ý ("cà chau"), nên so cả dấu; câu không dấu thì so bỏ dấu.
  const typedMarks = list.some(t => t.marked);
  const known = (t: Term) => t.unit || (typedMarks ? ix.vocab.get(t.fold)?.some(w => w.canon === t.canon) : ix.vocab.has(t.fold)) === true;
  const unknown = list.filter(t => !known(t)), othersKnown = unknown.length < list.length;
  if (unknown.length > 2 || (list.length > 1 && !othersKnown)) return { items: [] };
  // Từ nào cũng có thật mà không món nào chứa đủ cả câu ("ca chau"): chỉ thử đảo hai ký tự, vì có thể đơn giản là cửa hàng không bán.
  const onlySwaps = !unknown.length;
  if (onlySwaps && list.length === 1) return { items: [] };
  let tries: Term[][] = [[]];
  for (const t of list) {
    const fixed = onlySwaps || unknown.includes(t) ? corrections(t, ix as unknown as Index<SearchableProduct>, list.length === 1, othersKnown).filter(w => !onlySwaps || swapped(t.fold, w.fold)).map(w => term(w.raw)) : [];
    const options = unknown.includes(t) ? fixed : [t, ...fixed];
    tries = tries.flatMap(done => options.map(o => [...done, o]));
  }
  let best: { hits: Hit<T>[]; top: number } | null = null;
  for (const attempt of tries) {
    const hits = run(ix, attempt, 'exact'), top = Math.max(0, ...hits.map(h => h.rank));
    if (hits.length && (!best || top > best.top || (top === best.top && hits.length > best.hits.length))) best = { hits, top };
  }
  return best ? { items: sorted(best.hits), shownFor: best.hits.find(h => h.rank === best.top)!.words.join(' ') } : { items: [] };
}

/** Không có kết quả: gợi ý những từ trong câu mà cửa hàng có bán */
export function knownWords<T extends SearchableProduct>(products: readonly T[], query: string): string[] {
  const words = [...new Set(split(query))].filter(w => !FILLERS.has(w) && w.length > 1);
  return words.length < 2 ? [] : words.filter(w => run(indexOf(products), [term(w)], 'exact').length > 0).slice(0, 3);
}

/** Câu tìm trùng tên một quầy hoặc một loại hàng trong quầy: dẫn thẳng tới đó */
export function matchingAisle(categories: readonly { id: string; name: string; subcategories: { id: string; name: string }[] }[], query: string): { category: string; sub?: string; label: string } | null {
  const q = split(query).map(term), eq = (name: string) => { const w = split(name).map(word); return q.length > 0 && w.length === q.length && q.every((t, i) => same(t, w[i], 'exact')); };
  for (const c of categories) if (aisleNames(c.name).some(eq)) return { category: c.id, label: c.name };
  for (const c of categories) for (const s of c.subcategories) if (eq(s.name)) return { category: c.id, sub: s.id, label: s.name };
  return null;
}
