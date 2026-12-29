import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DataService } from '../core/data.service';
import { apiMessage } from '../core/auth.service';
import { VoucherService } from '../core/voucher.service';
import { ToastService } from '../core/toast.service';
import { vnDay } from '../core/vn-date';
import { categoryIdsToSend } from '../core/voucher-rules';
import { Voucher } from '../core/models';
import { VndPipe } from '../shared/vnd.pipe';
import { WriteGuardDirective } from '../shared/write-guard.directive';

@Component({
  selector: 'fm-admin-vouchers',
  imports: [ReactiveFormsModule, VndPipe, WriteGuardDirective],
  styles: `
    .vf-aisles { border: 1px solid var(--stone-2); border-radius: 3px; padding: 12px 14px 14px; display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px 16px; }
    .vf-aisles legend { padding: 0 6px; font-size: 14px; font-weight: 600; }
  `,
  template: `
    <div class="adm-head">
      <div><h1 class="h2">Voucher</h1><p>Mã tắt thì khách không áp dụng được nữa, kể cả mã đã lưu.</p></div>
      <button class="btn btn-forest" type="button" fmWrite (click)="edit(null)">Tạo mã mới</button>
    </div>
    <div class="card"><div class="tbl-wrap" tabindex="0"><table class="tbl">
      <thead><tr><th>Mã</th><th>Nội dung</th><th class="r">Mức giảm</th><th class="r">Đơn tối thiểu</th><th>Hiệu lực</th><th class="r">Đã dùng</th><th>Trạng thái</th><th><span class="sr">Thao tác</span></th></tr></thead>
      <tbody>
        @for (v of list(); track v.code) {
          <tr [class.dim]="!v.isActive">
            <td><b>{{ v.code }}</b></td>
            <td>{{ v.title }}<br><span class="small muted">{{ v.category === 'shipping' ? 'Giảm phí giao' : v.categoryIds?.length ? 'Chỉ quầy ' + vs.aisles(v) : 'Giảm tiền hàng, mọi quầy' }}{{ vs.isFirstOrderOnly(v) ? ' · chỉ khách mới' : '' }}{{ v.perUserLimit && v.perUserLimit > 1 ? ' · ' + v.perUserLimit + ' lần/khách' : '' }}</span></td>
            <td class="r num">{{ v.discountType === 'percent' ? v.discountValue + '%' : (v.discountValue | vnd) }}@if (v.maxDiscountValue) { <br><span class="small muted">tối đa {{ v.maxDiscountValue | vnd }}</span> }</td>
            <td class="r num">{{ v.minOrderValue | vnd }}</td>
            <td class="num small">{{ fmt(v.startDate) }} – {{ fmt(v.endDate) }}</td>
            <td class="r num">{{ v.usedCount ?? 0 }}{{ v.usageLimit ? ' / ' + v.usageLimit : '' }}</td>
            <td><span class="pill" [class.on]="v.isActive && v.endDate >= today" [class.warn]="v.isActive && v.endDate < today">{{ !v.isActive ? 'Đã tắt' : v.endDate < today ? 'Hết hạn' : 'Đang chạy' }}</span></td>
            <td class="r" style="white-space:nowrap"><button class="link-btn" type="button" (click)="edit(v)">Sửa</button><button class="link-btn" type="button" style="margin-left:12px" fmWrite (click)="toggle(v)">{{ v.isActive ? 'Tắt' : 'Bật' }}</button></td>
          </tr>
        }
      </tbody>
    </table></div></div>

    <dialog class="adm-dlg" #dlg aria-labelledby="vf-title">
      <form [formGroup]="form" (ngSubmit)="save()" novalidate>
        <h2 class="h3" id="vf-title">{{ editing() ? 'Sửa mã ' + editing()!.code : 'Tạo mã mới' }}</h2>
        <div class="form-grid">
          <div class="field"><label for="vf-code">Mã</label><input id="vf-code" formControlName="code" style="text-transform:uppercase">@if (codeErr()) { <span class="err">{{ codeErr() }}</span> }</div>
          <div class="field"><label for="vf-cat">Loại</label><select id="vf-cat" formControlName="category"><option value="product">Giảm tiền hàng</option><option value="shipping">Giảm phí giao</option></select></div>
          <div class="field full"><label for="vf-title">Tên hiển thị</label><input id="vf-title" formControlName="title" placeholder="Giảm 10% đơn đầu"></div>
          <div class="field"><label for="vf-type">Kiểu giảm</label><select id="vf-type" formControlName="discountType"><option value="percent">Phần trăm</option><option value="fixed">Số tiền</option></select></div>
          <div class="field"><label for="vf-val">Mức giảm ({{ form.controls.discountType.value === 'percent' ? '%' : 'đ' }})</label><input id="vf-val" type="number" min="1" formControlName="discountValue"></div>
          <div class="field"><label for="vf-min">Đơn tối thiểu (đ)</label><input id="vf-min" type="number" min="0" step="1000" formControlName="minOrderValue"></div>
          <div class="field"><label for="vf-max">Giảm tối đa (đ, 0 = không giới hạn)</label><input id="vf-max" type="number" min="0" step="1000" formControlName="maxDiscountValue"></div>
          <div class="field"><label for="vf-start">Từ ngày</label><input id="vf-start" type="date" formControlName="startDate"></div>
          <div class="field"><label for="vf-end">Đến ngày</label><input id="vf-end" type="date" formControlName="endDate"></div>
          <div class="field"><label for="vf-aud">Đối tượng</label><select id="vf-aud" formControlName="audience"><option value="all">Mọi khách đã đăng nhập</option><option value="new_customer">Chỉ khách mới (chưa có đơn)</option></select></div>
          <div class="field"><label for="vf-per">Số lần mỗi khách</label><input id="vf-per" type="number" min="1" formControlName="perUserLimit"></div>
          <div class="field"><label for="vf-lim">Tổng suất (0 = không giới hạn)</label><input id="vf-lim" type="number" min="0" formControlName="usageLimit"></div>
          @if (form.controls.category.value === 'product') {
            <fieldset class="full vf-aisles">
              <legend>Quầy áp dụng <span class="small muted">{{ aisles().length ? aisles().length + ' quầy' : 'không chọn là mọi quầy' }}</span></legend>
              @for (c of data.categories(); track c.id) {
                <label class="check"><input type="checkbox" [checked]="aisles().includes(c.id)" (change)="pick(c.id)"> {{ c.name }}</label>
              }
            </fieldset>
          }
          <label class="check full"><input type="checkbox" formControlName="isActive"> Đang chạy</label>
        </div>
        @if (tried() && formErr()) { <p class="err small">{{ formErr() }}</p> }
        <div class="acts"><button class="btn btn-stone" type="button" (click)="dlg.close()">Hủy</button><button fmWrite class="btn btn-forest" type="submit">Lưu</button></div>
      </form>
    </dialog>
  `
})
export class AdminVouchers {
  protected data = inject(DataService);
  protected vs = inject(VoucherService);
  private toast = inject(ToastService);
  protected list = this.data.vouchers;
  protected today = vnDay();
  protected dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected editing = signal<Voucher | null>(null);
  protected aisles = signal<string[]>([]);
  protected pick(id: string): void { this.aisles.update(l => l.includes(id) ? l.filter(x => x !== id) : [...l, id]); }
  protected tried = signal(false);
  protected form = inject(FormBuilder).nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9]{3,20}$/)]], title: ['', Validators.required],
    category: ['product' as Voucher['category']], discountType: ['percent' as Voucher['discountType']],
    discountValue: [10, [Validators.required, Validators.min(1)]], minOrderValue: [0, Validators.min(0)], maxDiscountValue: [0, Validators.min(0)],
    startDate: [''], endDate: [''], isActive: [true],
    audience: ['all' as NonNullable<Voucher['audience']>], perUserLimit: [1, [Validators.required, Validators.min(1)]], usageLimit: [0, Validators.min(0)]
  });
  protected busy = signal(false);
  protected fmt(d: string): string { return d ? d.split('-').reverse().join('/') : '—'; }
  protected codeErr(): string {
    const c = this.form.controls.code;
    if (!(c.touched || this.tried())) return '';
    if (c.invalid) return '3–20 chữ cái hoặc số, không dấu';
    if (!this.editing() && this.vs.find(c.value)) return 'Mã này đã tồn tại';
    return '';
  }
  protected formErr(): string {
    const v = this.form.getRawValue();
    if (!v.title.trim()) return 'Nhập tên hiển thị';
    if (v.discountType === 'percent' && v.discountValue > 100) return 'Phần trăm giảm tối đa 100';
    if (v.startDate && v.endDate && v.startDate > v.endDate) return 'Ngày kết thúc phải sau ngày bắt đầu';
    return '';
  }
  protected edit(v: Voucher | null): void {
    this.editing.set(v); this.tried.set(false); this.aisles.set(v?.categoryIds ?? []);
    this.form.reset(v ? { code: v.code, title: v.title, category: v.category, discountType: v.discountType, discountValue: v.discountValue, minOrderValue: v.minOrderValue, maxDiscountValue: v.maxDiscountValue ?? 0, startDate: v.startDate, endDate: v.endDate, isActive: v.isActive, audience: v.audience ?? 'all', perUserLimit: v.perUserLimit ?? 1, usageLimit: v.usageLimit ?? 0 }
      : { code: '', title: '', category: 'product', discountType: 'percent', discountValue: 10, minOrderValue: 0, maxDiscountValue: 0, startDate: vnDay(), endDate: vnDay(30), isActive: true, audience: 'all', perUserLimit: 1, usageLimit: 0 });
    if (v) this.form.controls.code.disable(); else this.form.controls.code.enable();
    this.dlg().nativeElement.showModal();
  }
  protected async save(): Promise<void> {
    this.tried.set(true); this.form.markAllAsTouched();
    if (this.form.invalid || this.codeErr() || this.formErr() || this.busy()) return;
    const f = this.form.getRawValue();
    const old = this.editing();
    const body: Partial<Voucher> = {
      code: f.code.trim().toUpperCase(), title: f.title.trim(), description: old?.description ?? f.title.trim(),
      category: f.category, discountType: f.discountType, discountValue: f.discountValue, minOrderValue: f.minOrderValue,
      maxDiscountValue: f.maxDiscountValue || null, startDate: f.startDate, endDate: f.endDate, isActive: f.isActive,
      audience: f.audience, perUserLimit: f.perUserLimit, usageLimit: f.usageLimit || null
    };
    const categoryIds = categoryIdsToSend(this.aisles(), old, f.category);
    if (categoryIds) body.categoryIds = categoryIds;
    this.busy.set(true);
    try {
      const saved = await this.data.saveVoucher(body, old?.id);
      this.dlg().nativeElement.close();
      this.toast.show(old ? `Đã lưu mã ${saved.code}` : `Đã tạo mã ${saved.code}`);
    } catch (error) { this.toast.show(apiMessage(error)); }
    finally { this.busy.set(false); }
  }
  protected async toggle(v: Voucher): Promise<void> {
    try { await this.data.saveVoucher({ isActive: !v.isActive }, v.id); this.toast.show(v.isActive ? `Đã tắt mã ${v.code}` : `Đã bật mã ${v.code}`); }
    catch (error) { this.toast.show(apiMessage(error)); }
  }
}
