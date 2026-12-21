/** Garaj paneli: parçaların seviyesi, fiyatı ve boya seçimi. Yalnızca içerik değişince yeniden yazar. */
import { PAINTS, UPGRADE_KINDS, UPGRADES, upgradeCost } from '../game/garage';
import type { Progress } from '../game/progress';

const number = new Intl.NumberFormat('tr-TR');

export interface GaragePanel {
  readonly open: boolean;
  toggle(force?: boolean): void;
  /** Boya satırında gösterilen seçenek (`PAINTS` dizini). */
  readonly paintChoice: number;
  /** Sıradaki boyayı gösterir; satın almaz. */
  nextPaint(): void;
  /** Paneli ilerlemenin son durumuna göre yeniler. */
  refresh(progress: Progress): void;
}

export function createGaragePanel(element: HTMLElement | null): GaragePanel {
  let open = false;
  let last = '';
  let choice = -1;
  return {
    get paintChoice() {
      return Math.max(0, choice);
    },
    nextPaint() {
      choice = (Math.max(0, choice) + 1) % PAINTS.length;
    },
    get open() {
      return open;
    },
    toggle(force) {
      open = force ?? !open;
      if (element) element.hidden = !open;
    },
    refresh(progress) {
      if (!element || !open) return;
      const rows = UPGRADE_KINDS.map((kind, index) => {
        const spec = UPGRADES[kind];
        const level = progress.upgrades[kind];
        const cost = upgradeCost(kind, level);
        const price = cost === null
          ? '<span class="done">en yüksek seviye</span>'
          : `<span class="${cost > progress.credits ? 'short' : 'price'}">${number.format(cost)} kredi</span>`;
        const pips = '●'.repeat(level) + '○'.repeat(spec.costs.length - level);
        return `<div class="row"><kbd>${index + 1}</kbd><span class="name">${spec.label}</span><span class="pips">${pips}</span><span class="effect">${spec.effect}</span>${price}</div>`;
      });
      // Panel ilk açıldığında seçenek, araçtaki boyadır.
      if (choice < 0) choice = progress.paint;
      const paint = PAINTS[choice]!;
      const paintPrice = choice === progress.paint
        ? '<span class="done">araçta</span>'
        : progress.ownsPaint(choice)
          ? '<span class="done">sende var</span>'
          : `<span class="${paint.cost > progress.credits ? 'short' : 'price'}">${number.format(paint.cost)} kredi</span>`;
      rows.push(
        `<div class="row"><kbd>4</kbd><span class="name">Boya</span><span class="pips">${paint.name}</span><span class="effect">4 sıradaki rengi gösterir, 5 uygular</span>${paintPrice}</div>`,
      );
      const html = `<strong>Garaj</strong><div class="balance">${number.format(progress.credits)} kredi</div>${rows.join('')}<div class="hint">Parça: 1–3 · Boya: 4 seç, 5 uygula · Kapat: G</div>`;
      if (html === last) return;
      last = html;
      element.innerHTML = html;
    },
  };
}
