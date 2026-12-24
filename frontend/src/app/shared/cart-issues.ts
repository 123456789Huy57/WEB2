import { Component, inject, signal } from '@angular/core';
import { CartService } from '../core/cart.service';
import { ProductService } from '../core/product.service';
import { ImgFallbackDirective } from './img-fallback.directive';

/** Món trong giỏ vừa đổi tồn kho hoặc ngừng bán: nói rõ món nào, còn bao nhiêu, và sửa bằng một nút.
 *  Server không cho đặt đơn khi giỏ còn dòng lỗi, nên khung này phải hiện ở mọi nơi có nút đặt hàng. */
@Component({
  selector: 'fm-cart-issues',
  imports: [ImgFallbackDirective],
  styles: `
    :host { display: block; }
    .ci { margin-bottom: 16px; padding: 16px 20px; border: 1.5px solid var(--sale); border-radius: var(--r); background: var(--paper); }
    .ci:focus { outline: none; }
    .ci-h { font-weight: 600; color: var(--sale); }
    ul { list-style: none; margin: 8px 0 0; padding: 0; }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 10px 0; }
    li + li { border-top: 1px solid var(--stone-2); }
    .ph { flex: 0 0 48px; height: 48px; }
    .ph img { padding: 8%; }
    .t { flex: 1 1 120px; min-width: 0; }
    .t b { display: block; font-weight: 500; line-height: 1.35; }
  `,
  template: `
    @if (cart.problems().length) {
      <div class="ci" id="cart-issues" tabindex="-1" role="alert">
        <p class="ci-h">{{ cart.problems().length }} món cần sửa trước khi đặt hàng</p>
        <ul>
          @for (x of cart.problems(); track x.issue.productId) {
            <li>
              @if (x.p) { <span class="ph"><img [fmImg]="x.name" [src]="ps.img(x.p)" alt=""></span> }
              <span class="t"><b>{{ x.name }}</b><span class="small muted">{{ reason(x) }}</span></span>
              <button class="btn btn-sm" [class.btn-forest]="x.keep > 0" [class.btn-stone]="!x.keep" type="button" [disabled]="busy() === x.issue.productId" (click)="fix(x)">
                {{ x.keep && x.p ? 'Lấy ' + ps.qtyLabel(x.p, x.keep) : 'Bỏ món' }}<span class="sr"> {{ x.name }}</span>
              </button>
            </li>
          }
        </ul>
      </div>
    }
  `
})
export class CartIssues {
  protected cart = inject(CartService);
  protected ps = inject(ProductService);
  protected busy = signal('');

  protected reason({ issue, p, keep }: ReturnType<CartService['problems']>[number]): string {
    if (!p || issue.code === 'PRODUCT_UNAVAILABLE') return 'Cửa hàng ngừng bán món này.';
    const want = this.ps.qtyLabel(p, issue.requested ?? 0);
    if (issue.code === 'INVALID_QUANTITY') return `Món này bán theo nấc ${this.ps.qtyLabel(p, issue.step ?? this.ps.step(p))}, giỏ đang có ${want}.`;
    return keep > 0 ? `Bạn chọn ${want}, kho chỉ còn ${this.ps.qtyLabel(p, keep)}.` : 'Vừa hết hàng.';
  }
  protected async fix(x: ReturnType<CartService['problems']>[number]): Promise<void> {
    this.busy.set(x.issue.productId);
    try { await this.cart.resolve(x.issue, x.keep); } finally { this.busy.set(''); }
  }
}
