import { Injectable, signal } from '@angular/core';

/** Ô chọn thêm trong hộp xác nhận; để trống được */
export interface ConfirmChoice { label: string; options: { value: string; label: string }[]; }
export interface ConfirmRequest { title: string; message: string; ok: string; danger?: boolean; choice?: ConfirmChoice; resolve: (v: boolean) => void; }

/** Hộp xác nhận trong trang (thay cho window.confirm, vốn bị chặn ở một số trình duyệt nhúng) */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly current = signal<ConfirmRequest | null>(null);
  ask(title: string, message: string, ok = 'Đồng ý', danger = true): Promise<boolean> {
    return new Promise(resolve => this.current.set({ title, message, ok, danger, resolve }));
  }
  /** Hỏi kèm một ô chọn. Trả về null nếu bấm Quay lại, chuỗi rỗng nếu đồng ý mà không chọn gì. */
  async askWithChoice(title: string, message: string, ok: string, choice: ConfirmChoice): Promise<string | null> {
    this.picked.set('');
    const yes = await new Promise<boolean>(resolve => this.current.set({ title, message, ok, danger: true, choice, resolve }));
    return yes ? this.picked() : null;
  }
  readonly picked = signal('');
  answer(v: boolean): void { const c = this.current(); this.current.set(null); c?.resolve(v); }
}
