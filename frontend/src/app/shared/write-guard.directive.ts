import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';

export const READONLY_REASON = 'Tài khoản demo chỉ xem được';

/**
 * Gắn lên mọi nút ghi dữ liệu: <button fmWrite ...>. Tài khoản chỉ xem thì nút mờ đi, vẫn chọn được bằng bàn phím
 * để đọc được lý do, và bấm vào không có tác dụng. Đây chỉ là phần giao diện: server mới là nơi chặn thật.
 */
@Directive({
  selector: '[fmWrite]',
  host: { '[class.locked]': 'locked()', '[attr.aria-disabled]': 'locked() || null', '[attr.title]': 'locked() ? reason : null' }
})
export class WriteGuardDirective {
  protected locked = inject(AuthService).readOnly;
  protected readonly reason = READONLY_REASON;
  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement, toast = inject(ToastService);
    // Nghe ở pha capture để chạy trước (click) của nút; chặn cả nút submit khi bấm Enter trong form.
    const stop = (e: Event) => {
      if (!this.locked()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      toast.show(`${READONLY_REASON}, không thay đổi được dữ liệu.`);
    };
    el.addEventListener('click', stop, true);
    inject(DestroyRef).onDestroy(() => el.removeEventListener('click', stop, true));
  }
}
