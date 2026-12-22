/**
 * Yükleme ve karşılama ekranı. Ekranın kendisi `index.html` içindedir: betik inmeden önce de görünür.
 * Bu dosya yalnızca ilerlemeyi yazar ve oyun hazır olunca ekranı kaldırır.
 */
export interface LoadingScreen {
  /** İlerlemeyi (0–1) ve o an yapılan işi yazar. İlerleme geri gitmez. */
  progress(fraction: number, label: string): void;
  /**
   * Oyun hazır: şehir arkada görünür, oyuncudan bir tuş beklenir. `auto` verilirse beklemeden kapanır
   * (deneme bağlantıları ve görüntü denetimi için).
   */
  ready(auto: boolean): void;
  /** Hata ekranı açılacağı zaman yükleme ekranını hemen kaldırır. */
  remove(): void;
}

/** Deneme bağlantıları karşılama ekranında beklemez: oyun doğrudan istenen yerde açılır. */
export function skipsWelcome(search: string): boolean {
  const params = new URLSearchParams(search);
  return ['event', 'at', 'cam', 'time', 'world'].some((name) => params.has(name));
}

export function createLoadingScreen(): LoadingScreen {
  const root = document.getElementById('loading');
  const fill = document.getElementById('loading-fill');
  const label = document.getElementById('loading-label');
  let shown = 0;
  let closed = false;

  const remove = () => {
    if (closed) return;
    closed = true;
    document.body.classList.remove('loading');
    root?.remove();
  };

  /** Ekranı solarak kapatır; göstergeler aynı anda görünür. */
  const dismiss = () => {
    if (closed || !root) return remove();
    document.body.classList.remove('loading');
    root.classList.add('leaving');
    // Geçiş olayı gelmezse (sekme arkadaysa) ekran yine de kalkar.
    setTimeout(remove, 600);
  };

  return {
    progress(fraction, text) {
      shown = Math.max(shown, Math.min(1, fraction));
      if (fill) {
        if (fill.classList.contains('waiting')) {
          // Gezen çubuktan ilerleme çubuğuna geçiş: dolu görünüp küçülmesin diye ilk değer geçişsiz yazılır.
          fill.classList.remove('waiting');
          fill.style.transition = 'none';
          fill.style.transform = 'scaleX(0)';
          void fill.offsetWidth;
          fill.style.transition = '';
        }
        fill.style.transform = `scaleX(${shown.toFixed(3)})`;
      }
      if (label) label.textContent = text;
    },
    ready(auto) {
      if (closed) return;
      if (auto || !root) return dismiss();
      this.progress(1, 'Hazır');
      root.classList.add('ready');
      if (label) label.textContent = 'Başlamak için bir tuşa bas ya da tıkla';
      let polling = 0;
      const start = () => {
        window.removeEventListener('keydown', start);
        window.removeEventListener('pointerdown', start);
        cancelAnimationFrame(polling);
        dismiss();
      };
      window.addEventListener('keydown', start);
      window.addEventListener('pointerdown', start);
      // Oyun kolu olay göndermez: herhangi bir düğmesi basılı mı diye bakılır.
      const poll = () => {
        const pads = navigator.getGamepads?.() ?? [];
        if (pads.some((pad) => pad?.buttons.some((button) => button.pressed))) return start();
        polling = requestAnimationFrame(poll);
      };
      polling = requestAnimationFrame(poll);
    },
    remove,
  };
}
