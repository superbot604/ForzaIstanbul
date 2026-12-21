/** Küçük harita: aracın çevresindeki yollar, etkinlik noktaları ve denemenin rotası. Araç hep yukarı bakar. */
import { OVERVIEW_UNIT, type MapEvent, type RoadOverview } from '../map/eventFormat';
import type { EventDirector } from '../game/eventDirector';
import { rivalPose } from '../game/rivals';

/** Haritanın gösterdiği yarıçap (m). */
const RANGE = 260;
const ROAD_WIDTH: Record<string, number> = { motorway: 3.2, primary: 3, secondary: 2.4, tertiary: 2, street: 1.3, service: 0.8 };

interface Line {
  points: Float32Array;
  minX: number; minZ: number; maxX: number; maxZ: number;
  width: number;
}

function toLine(coords: readonly number[], width: number): Line {
  const points = new Float32Array(coords.length);
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < coords.length; i += 2) {
    const x = coords[i]! * OVERVIEW_UNIT;
    const z = coords[i + 1]! * OVERVIEW_UNIT;
    points[i] = x;
    points[i + 1] = z;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  return { points, minX, minZ, maxX, maxZ, width };
}

export interface Minimap {
  /** @param heading aracın baktığı yön (rad, +Z'den +X'e doğru) */
  draw(x: number, z: number, heading: number, director: EventDirector): void;
}

export function createMinimap(canvas: HTMLCanvasElement, overview: RoadOverview, events: readonly MapEvent[]): Minimap {
  const size = canvas.clientWidth || 190;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(size * ratio);
  canvas.height = Math.round(size * ratio);
  const context = canvas.getContext('2d');
  const roads = overview.roads
    .map((road) => toLine(road.p, ROAD_WIDTH[road.k] ?? 1))
    // Kalın yollar ince yolların üstüne çizilir.
    .sort((a, b) => a.width - b.width);
  const routes = new Map(events.map((event) => [event.id, toLine(event.route, 3.4)]));
  const half = size / 2;
  const scale = half / RANGE;

  function trace(line: Line): void {
    if (!context) return;
    context.beginPath();
    context.moveTo(line.points[0]!, line.points[1]!);
    for (let i = 2; i < line.points.length; i += 2) context.lineTo(line.points[i]!, line.points[i + 1]!);
    context.stroke();
  }

  return {
    draw(x, z, heading, director) {
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size, size);
      context.save();
      context.beginPath();
      context.arc(half, half, half - 1, 0, Math.PI * 2);
      context.clip();
      context.fillStyle = 'rgba(13, 17, 23, 0.72)';
      context.fillRect(0, 0, size, size);

      // Dünya → harita: araç ortada, baktığı yön yukarıda.
      const cos = Math.cos(heading + Math.PI);
      const sin = Math.sin(heading + Math.PI);
      const project = (wx: number, wz: number): [number, number] => {
        const dx = (wx - x) * scale;
        const dz = (wz - z) * scale;
        return [half + dx * cos - dz * sin, half + dx * sin + dz * cos];
      };
      context.save();
      context.translate(half, half);
      context.rotate(heading + Math.PI);
      context.scale(scale, scale);
      context.translate(-x, -z);
      context.lineCap = 'round';
      context.lineJoin = 'round';
      // Dönen haritada görünen alan, yarıçapı kadar bir karedir.
      const reach = RANGE * 1.05;
      context.strokeStyle = 'rgba(230, 237, 243, 0.78)';
      for (const road of roads) {
        if (road.maxX < x - reach || road.minX > x + reach || road.maxZ < z - reach || road.minZ > z + reach) continue;
        context.lineWidth = road.width / scale;
        trace(road);
      }
      const run = director.run;
      const route = run ? routes.get(run.event.id) : null;
      if (route) {
        context.strokeStyle = '#ffb020';
        context.lineWidth = route.width / scale;
        trace(route);
      }
      context.restore();

      const dot = (wx: number, wz: number, color: string, radius: number, pin: boolean): void => {
        let [px, py] = project(wx, wz);
        const distance = Math.hypot(px - half, py - half);
        const edge = half - 7;
        if (distance > edge) {
          // Harita dışındaki hedef kenara iğnelenir: yönü yine görünür.
          if (!pin) return;
          px = half + ((px - half) / distance) * edge;
          py = half + ((py - half) / distance) * edge;
        }
        context.beginPath();
        context.arc(px, py, radius, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
        context.lineWidth = 1.5;
        context.strokeStyle = 'rgba(13, 17, 23, 0.9)';
        context.stroke();
      };
      if (run) {
        const gates = run.event.gates;
        const finish = gates[gates.length - 1];
        if (finish) dot(finish.x, finish.z, '#4dff88', 5, true);
        const next = run.gate;
        if (next && !run.finishNext) dot(next.x, next.z, '#ffb020', 4.5, true);
        if (run.path) {
          for (const rival of run.rivals) {
            const pose = rivalPose(run.path, rival);
            dot(pose.x, pose.z, '#ff5d7a', 3.5, false);
          }
        }
      } else {
        for (const event of events) {
          // Denemeler harita dışındayken kenara iğnelenir; hız noktaları yalnızca yakındayken görünür.
          if (event.kind === 'trial') dot(event.start.x, event.start.z, '#39c6ff', 5, true);
          else if (event.kind !== 'speed') dot(event.start.x, event.start.z, '#ff5d7a', 5, true);
          else dot(event.start.x, event.start.z, '#c58cff', 4, false);
        }
      }

      // Araç: ortada, yukarı bakan ok.
      context.beginPath();
      context.moveTo(half, half - 8);
      context.lineTo(half + 5.5, half + 6);
      context.lineTo(half, half + 3);
      context.lineTo(half - 5.5, half + 6);
      context.closePath();
      context.fillStyle = '#ff4d5a';
      context.fill();
      context.lineWidth = 1.5;
      context.strokeStyle = '#fff';
      context.stroke();

      // Kuzey işareti.
      const northX = half + (0 * cos - -1 * sin) * (half - 12);
      const northY = half + (0 * sin + -1 * cos) * (half - 12);
      context.fillStyle = 'rgba(230, 237, 243, 0.9)';
      context.font = '600 10px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('K', northX, northY);
      context.restore();

      context.beginPath();
      context.arc(half, half, half - 1, 0, Math.PI * 2);
      context.lineWidth = 2;
      context.strokeStyle = 'rgba(230, 237, 243, 0.35)';
      context.stroke();
    },
  };
}
