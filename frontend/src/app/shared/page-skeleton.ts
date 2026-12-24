import { Component, computed, input } from '@angular/core';

/** Khung chờ cả trang, hiện khi mở thẳng một trang con mà dữ liệu chưa về (server Render đang ngủ, mạng chậm).
 *  Dùng đúng lưới của trang thật nên khi dữ liệu về, nội dung nằm đúng chỗ, footer không nhảy. */
@Component({
  selector: 'fm-page-skeleton',
  host: { role: 'status', 'aria-label': 'Đang tải trang' },
  styles: `
    :host { display: block; min-height: 100svh; }
    .t { width: min(320px, 60%); height: 44px; }
    .d { width: min(460px, 85%); height: 16px; margin-top: 18px; }
    .side { display: grid; gap: 14px; align-content: start; }
    .side .skel { height: 20px; }
    .cols { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 56px; }
    .cols .p-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .pd { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 64px; padding-top: 72px; }
    .pd .media { aspect-ratio: 1; }
    .rows { display: grid; gap: 24px; }
    .rows .skel { height: 104px; }
    .box { height: 320px; }
    @media (max-width: 1000px) { .cols { grid-template-columns: minmax(0, 1fr); } .side { display: none; } }
    @media (max-width: 900px) { .pd { grid-template-columns: minmax(0, 1fr); gap: 32px; } .pd .media { aspect-ratio: 4 / 3; } }
    @media (max-width: 640px) { .cols .p-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
  template: `
    @switch (kind()) {
      @case ('product') {
        <div class="band pd"><span class="skel media"></span><div class="skel-lines"><span class="skel t"></span><span class="skel short"></span><span class="skel"></span><span class="skel"></span></div></div>
      }
      @default {
        <div class="page-head band"><span class="skel t"></span><span class="skel d"></span></div>
        <div class="band">
          @if (kind() === 'grid') {
            <div class="cols">
              <div class="side">@for (i of six; track i) { <span class="skel"></span> }</div>
              <div class="p-grid">@for (i of six; track i) { <div class="skel-card"><span class="skel img"></span><span class="skel t"></span><span class="skel p"></span></div> }</div>
            </div>
          } @else if (kind() === 'cart') {
            <div class="split"><div class="rows">@for (i of [1, 2, 3]; track i) { <span class="skel"></span> }</div><span class="skel box"></span></div>
          } @else {
            <div class="rows">@for (i of [1, 2, 3]; track i) { <span class="skel"></span> }</div>
          }
        </div>
      }
    }
  `
})
export class PageSkeleton {
  readonly path = input('');
  protected six = [1, 2, 3, 4, 5, 6];
  protected kind = computed(() => {
    const p = this.path();
    if (/^\/san-pham\/./.test(p)) return 'product';
    if (/^\/(san-pham|uu-dai)/.test(p)) return 'grid';
    return /^\/(gio-hang|thanh-toan)/.test(p) ? 'cart' : 'rows';
  });
}
