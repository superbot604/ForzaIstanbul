/** Etkinlik arayüzü: başlatma önerisi, geri sayım, süre ve sonuç. Yalnızca değişen metni yazar. */
import type { EventDirector } from '../game/eventDirector';
import { formatTime, MEDAL_LABEL } from '../game/timeTrial';
import type { MapEvent } from '../map/eventFormat';
import type { Reward } from '../game/progress';

const KIND_LABEL: Record<MapEvent['kind'], string> = {
  trial: 'Zamana karşı', speed: 'Hız noktası', sprint: 'Sprint', circuit: 'Tur yarışı',
};

const number = new Intl.NumberFormat('tr-TR');

/** Ödül satırı: kazanılan kredi ve itibar; ikisi de yoksa boş. */
function rewardLine(reward: Reward): string {
  const parts: string[] = [];
  if (reward.credits > 0) parts.push(`+${number.format(reward.credits)} kredi`);
  if (reward.reputation > 0) parts.push(`+${reward.reputation} itibar`);
  if (reward.levelUp !== null) parts.push(`Seviye ${reward.levelUp}`);
  return parts.join(' · ');
}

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
  const toast = writer(root.getElementById('toast'), true);
  const wallet = writer(root.getElementById('wallet'));

  return {
    update(director) {
      const run = director.run;
      if (race) race.hidden = !run;
      const { progress } = director;
      const level = progress.level;
      wallet(`${number.format(progress.credits)} kredi · Seviye ${level.level} (${level.into}/${level.needed} itibar)`);

      const trap = director.speedResult;
      if (trap) {
        const { reward } = trap;
        const medal = reward.medal
          ? `<span class="medal ${reward.medal}">${MEDAL_LABEL[reward.medal]}</span>`
          : `<span class="medal">Bronz için ${trap.event.targets[2]} km/sa</span>`;
        const best = reward.record ? 'Yeni en iyi hız' : `En iyi ${Math.round(reward.previousBest ?? trap.kmh)} km/sa`;
        const paid = rewardLine(reward);
        toast(`<strong>${trap.event.name}</strong><span class="time">${Math.round(trap.kmh)} km/sa</span>${medal}${best}${paid ? `\n${paid}` : ''}`);
      } else {
        toast(null);
      }
      if (run) {
        name(run.event.name);
        time(formatTime(run.elapsed));
        const best = director.best(run.event.id);
        const gate = `Kapı ${Math.min(run.nextGate + 1, run.totalGates)}/${run.totalGates}`;
        if (run.raced) {
          info(`Sıra ${run.position}/${run.rivals.length + 1}` + (run.laps > 1 ? ` · Tur ${run.lap}/${run.laps}` : '') + ` · ${gate}`);
        } else {
          info(`${gate} · Altın ${formatTime(run.event.targets[0])}` + (best === null ? '' : ` · En iyi ${formatTime(best)}`));
        }
        countdown(run.phase === 'countdown' ? String(Math.max(1, Math.ceil(run.countdown))) : run.elapsed < 1 ? 'BAŞLA' : null);
      } else {
        countdown(null);
      }

      const nearby = !run && !director.result ? director.nearby : null;
      if (nearby) {
        const best = director.best(nearby.id);
        const laps = nearby.laps ?? 1;
        const detail = nearby.kind === 'trial'
          ? `Altın ${formatTime(nearby.targets[0])}`
          : `${nearby.rivals ?? 0} rakip` + (laps > 1 ? ` · ${laps} tur` : '');
        const held = director.progress.medal(nearby.id);
        prompt(
          `<strong>${nearby.name}</strong>${KIND_LABEL[nearby.kind]} · ${kilometres(nearby.length * laps)} · ${detail}` +
            (best === null ? '' : ` · En iyi ${formatTime(best)}`) + (held ? ` · ${MEDAL_LABEL[held]}` : '') + '\nBaşlamak için Enter',
        );
      } else {
        prompt(null);
      }

      const done = director.result;
      if (done) {
        const { reward } = done;
        const place = done.place === null ? '' : `${done.place}. sıra (${done.racers} araç) · `;
        const medal = reward.medal
          ? `<span class="medal ${reward.medal}">${place}${MEDAL_LABEL[reward.medal]} madalya</span>`
          : done.place === null
            ? `<span class="medal">Madalya yok · Bronz ${formatTime(done.event.targets[2])}</span>`
            : `<span class="medal">${place}Madalya ilk üçe</span>`;
        const best = reward.record
          ? reward.previousBest === null ? 'İlk süren kaydedildi' : `Yeni en iyi süre (önceki ${formatTime(reward.previousBest)})`
          : `En iyi süren ${formatTime(reward.previousBest ?? done.seconds)}`;
        const paid = rewardLine(reward);
        result(`<strong>${done.event.name}</strong><span class="time">${formatTime(done.seconds)}</span>${medal}${best}${paid ? `\n${paid}` : ''}\nYeniden: Enter · Kapat: Esc`);
      } else {
        result(null);
      }
    },
  };
}
