/** Luật voucher theo quầy, bản dùng để gợi ý trên giao diện. Server tính lại và quyết định (vouchers.service.js). */
export interface CartLineValue { category: string; total: number; }

/** Tiền hàng được tính giảm: chỉ các món thuộc quầy của mã; mã không chọn quầy thì tính mọi món */
export const eligibleTotal = (categoryIds: readonly string[] | undefined, lines: readonly CartLineValue[]): number =>
  lines.filter(l => !categoryIds?.length || categoryIds.includes(l.category)).reduce((sum, l) => sum + l.total, 0);

/**
 * Danh sách quầy cần gửi khi admin lưu mã. undefined nghĩa là không gửi trường này.
 * - Mã đã từng chọn quầy thì luôn gửi, kể cả danh sách rỗng, nếu không server giữ quầy cũ và admin không gỡ được.
 * - Mã chưa có trường này và không chọn quầy nào thì không gửi, vì backend bản cũ từ chối trường lạ.
 * - Mã giảm phí giao không đi cùng quầy.
 */
export function categoryIdsToSend(selected: readonly string[], old: { categoryIds?: string[] } | null | undefined, kind: 'product' | 'shipping'): string[] | undefined {
  const next = kind === 'shipping' ? [] : [...selected];
  return next.length || old?.categoryIds ? next : undefined;
}
