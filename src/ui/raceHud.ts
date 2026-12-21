/** Etkinlik arayüzü: başlatma önerisi, geri sayım, süre ve sonuç. Yalnızca değişen metni yazar. */
import type { EventDirector } from '../game/eventDirector';
import { formatTime, MEDAL_LABEL } from '../game/timeTrial';
import type { MapEvent } from '../map/eventFormat';

const KIND_LABEL: Record<MapEvent['kind'], string> = { trial: 'Zamana karşı' };

function kilometres(metres: number): string {
  return `${(metres / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Aynı içerik yeniden yazılmasın diye son değeri tutar. */
function writer(element: HTMLElement | null, html = false): (value: string | null) => void {
  let last: string | null = null;
  return (value) => {
    if (!element || value === last) return;
    last = value;
    element.hidden = value === null;
    if (value === null) return;
    if (html) element.innerHTML = value;
    else element.textContent = value;
  };
}

export interface RaceHud {
  update(director: EventDirector): void;
}

export function createRaceHud(root: Document = document): RaceHud {
  const race = root.getElementById('race');
  const name = writer(root.getElementById('race-name'));
  const time = writer(root.getElementById('race-time'));
  const info = writer(root.getElementById('race-info'));
  const countdown = writer(root.getElementById('countdown'));
  const prompt = writer(root.getElementById('event-prompt'), true);
  const result = writer(root.getElementById('result'), true);

  return {
    update(director) {
      const run = director.run;
      if (race) race.hidden = !run;
      if (run) {
        const gates = run.event.gates.length;
        name(run.event.name);
        time(formatTime(run.elapsed));
        const best = director.best(run.event.id);
        info(`Kapı ${Math.min(run.nextGate + 1, gates)}/${gates} · Altın ${formatTime(run.event.targets[0])}` + (best === null ? '' : ` · En iyi ${formatTime(best)}`));
        countdown(run.phase === 'countdown' ? String(Math.max(1, Math.ceil(run.countdown))) : run.elapsed < 1 ? 'BAŞLA' : null);
      } else {
        countdown(null);
      }

      const nearby = !run && !director.result ? director.nearby : null;
      if (nearby) {
        const best = director.best(nearby.id);
        prompt(
          `<strong>${nearby.name}</strong>${KIND_LABEL[nearby.kind]} · ${kilometres(nearby.length)} · Altın ${formatTime(nearby.targets[0])}` +
            (best === null ? '' : ` · En iyi ${formatTime(best)}`) + '\nBaşlamak için Enter',
        );
      } else {
        prompt(null);
      }

      const done = director.result;
      if (done) {
        const medal = done.medal
          ? `<span class="medal ${done.medal}">${MEDAL_LABEL[done.medal]} madalya</span>`
          : `<span class="medal">Madalya yok · Bronz ${formatTime(done.event.targets[2])}</span>`;
        const best = done.record
          ? done.previousBest === null ? 'İlk süren kaydedildi' : `Yeni en iyi süre (önceki ${formatTime(done.previousBest)})`
          : `En iyi süren ${formatTime(done.previousBest ?? done.seconds)}`;
        result(`<strong>${done.event.name}</strong><span class="time">${formatTime(done.seconds)}</span>${medal}${best}\nYeniden: Enter · Kapat: Esc`);
      } else {
        result(null);
      }
    },
  };
}
