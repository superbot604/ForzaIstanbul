/**
 * Tam ekran şehir haritası: bütün yollar, etkinlikler, kazanılan madalyalar ve aracın yeri. Kuzey yukarıdadır.
 * Yollar bir kez ayrı bir tuvale çizilir; her karede yalnızca işaretler yenilenir.
 */
import { OVERVIEW_UNIT, type EventKind, type MapEvent, type RoadOverview } from '../map/eventFormat';
import type { Progress } from '../game/progress';
import { formatTime, MEDAL_LABEL } from '../game/timeTrial';

const ROAD_WIDTH: Record<string, number> = { motorway: 3, primary: 2.6, secondary: 2, tertiary: 1.6, street: 1, service: 0.6 };
const KIND_COLOR: Record<EventKind, string> = { trial: '#39c6ff', sprint: '#ff5d7a', circuit: '#ff5d7a', speed: '#c58cff' };
const KIND_LABEL: Record<EventKind, string> = { trial: 'Zamana karşı', sprint: 'Sprint', circuit: 'Tur yarışı', speed: 'Hız noktası' };
const MEDAL_COLOR = { gold: '#ffd24a', silver: '#d5dbe3', bronze: '#d08a4e' } as const;
/** Haritanın çevresinde bırakılan boşluk (px) ve sağdaki liste için ayrılan genişlik (px). */
const MARGIN = 28;
const LIST_WIDTH = 330;

export interface CityMap {
  readonly open: boolean;
  toggle(force?: boolean): void;
  /** Açıkken her karede çağrılır. */
  draw(x: number, z: number, heading: number, progress: Progress): void;
  /** Listedeki sıra numarasına (1'den başlar) karşılık gelen etkinlik. */
  eventAt(number: number): MapEvent | null;
}

/** Etkinliğin kayıtlı en iyi sonucu, türüne göre yazılır. */
function bestText(event: MapEvent, progress: Progress): string {
  const best = progress.best(event.id);
  if (best === null) return 'henüz denenmedi';
  if (event.kind === 'speed') return `${Math.round(best)} km/sa`;
  return formatTime(best);
}

export function createCityMap(element: HTMLElement | null, overview: RoadOverview, events: readonly MapEvent[]): CityMap {
  let open = false;
  const canvas = document.createElement('canvas');
  const list = document.createElement('div');
  list.className = 'list';
  element?.append(canvas, list);
  const context = canvas.getContext('2d');
  const base = document.createElement('canvas');
  let layout = { width: 0, height: 0, ratio: 1, scale: 1, offsetX: 0, offsetZ: 0 };
  let lastList = '';

  // Bölgenin sınırları yolların kapladığı alandan çıkar.
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const road of overview.roads) {
    for (let i = 0; i < road.p.length; i += 2) {
      const x = road.p[i]! * OVERVIEW_UNIT;
      const z = road.p[i + 1]! * OVERVIEW_UNIT;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  const sorted = [...overview.roads].sort((a, b) => (ROAD_WIDTH[a.k] ?? 1) - (ROAD_WIDTH[b.k] ?? 1));

  const project = (x: number, z: number): [number, number] => [
    layout.offsetX + (x - minX) * layout.scale,
    layout.offsetZ + (z - minZ) * layout.scale,
  ];

  function trace(target: CanvasRenderingContext2D, coords: readonly number[]): void {
    target.beginPath();
    for (let i = 0; i < coords.length; i += 2) {
      const [px, py] = project(coords[i]! * OVERVIEW_UNIT, coords[i + 1]! * OVERVIEW_UNIT);
      if (i === 0) target.moveTo(px, py);
      else target.lineTo(px, py);
    }
    target.stroke();
  }

  /** Pencere ölçüsü değiştiyse yerleşimi ve yol katmanını yeniden kurar. */
  function resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (width === layout.width && height === layout.height && ratio === layout.ratio) return;
    const room = Math.max(200, width - LIST_WIDTH - MARGIN * 2);
    const scale = Math.min(room / (maxX - minX), (height - MARGIN * 2) / (maxZ - minZ));
    layout = {
      width, height, ratio, scale,
      offsetX: MARGIN + (room - (maxX - minX) * scale) / 2,
      offsetZ: MARGIN + (height - MARGIN * 2 - (maxZ - minZ) * scale) / 2,
    };
    for (const target of [canvas, base]) {
      target.width = Math.round(width * ratio);
      target.height = Math.round(height * ratio);
    }
    const layer = base.getContext('2d');
    if (!layer) return;
    layer.setTransform(ratio, 0, 0, ratio, 0, 0);
    layer.lineCap = 'round';
    layer.lineJoin = 'round';
    layer.strokeStyle = 'rgba(230, 237, 243, 0.7)';
    for (const road of sorted) {
      layer.lineWidth = ROAD_WIDTH[road.k] ?? 1;
      trace(layer, road.p);
    }
    // Etkinlik rotaları türünün renginde, yolların üstünde durur.
    layer.globalAlpha = 0.55;
    for (const event of events) {
      if (event.kind === 'speed') continue;
      layer.strokeStyle = KIND_COLOR[event.kind];
      layer.lineWidth = 3;
      trace(layer, event.route);
    }
    layer.globalAlpha = 1;
  }

  return {
    get open() {
      return open;
    },
    toggle(force) {
      open = force ?? !open;
      if (element) element.hidden = !open;
    },
    eventAt(number) {
      return events[number - 1] ?? null;
    },
    draw(x, z, heading, progress) {
      if (!open || !context || !element) return;
      resize();
      const { ratio } = layout;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(base, 0, 0);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.textAlign = 'center';
      context.textBaseline = 'middle';

      events.forEach((event, index) => {
        const [px, py] = project(event.start.x, event.start.z);
        const medal = progress.medal(event.id);
        context.beginPath();
        context.arc(px, py, 11, 0, Math.PI * 2);
        context.fillStyle = KIND_COLOR[event.kind];
        context.fill();
        context.lineWidth = 3;
        context.strokeStyle = medal ? MEDAL_COLOR[medal] : 'rgba(13, 17, 23, 0.9)';
        context.stroke();
        context.fillStyle = '#0d1117';
        context.font = '700 12px system-ui, sans-serif';
        context.fillText(String(index + 1), px, py + 0.5);
      });

      // Araç: baktığı yöne dönük ok. Dünya yönü +Z'den +X'e doğru ölçülür; haritada +Z aşağıdır.
      const [cx, cy] = project(x, z);
      context.save();
      context.translate(cx, cy);
      context.rotate(Math.PI - heading);
      context.beginPath();
      context.moveTo(0, -11);
      context.lineTo(7.5, 8);
      context.lineTo(0, 4);
      context.lineTo(-7.5, 8);
      context.closePath();
      context.fillStyle = '#ff4d5a';
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = '#fff';
      context.stroke();
      context.restore();

      const rows = events.map((event, index) => {
        const medal = progress.medal(event.id);
        const medalText = medal ? `<span style="color:${MEDAL_COLOR[medal]}">${MEDAL_LABEL[medal]}</span> · ` : '';
        return `<div class="row"><span class="badge" style="background:${KIND_COLOR[event.kind]}">${index + 1}</span>` +
          `<span><strong>${event.name}</strong><small>${KIND_LABEL[event.kind]} · ${medalText}${bestText(event, progress)}</small></span></div>`;
      });
      const earned = events.filter((event) => progress.medal(event.id)).length;
      const html = `<h2>Beşiktaş–Ortaköy</h2><p>${earned}/${events.length} etkinlikte madalya</p>${rows.join('')}` +
        '<p class="hint">1–9: etkinliğe git · H: haritayı kapat</p>';
      if (html !== lastList) {
        lastList = html;
        list.innerHTML = html;
      }
    },
  };
}
