/// <reference lib="webworker" />
import type { Tile } from '../map/tileFormat.ts';
import { buildTileGeometry, transferables, type TileGeometry } from './tileGeometry.ts';

/** Ana iş parçacığından gelen istek. */
export interface TileRequest {
  key: string;
  /** Karo dosyasının tam adresi. */
  url: string;
}

export type TileResponse =
  | { key: string; ok: true; geometry: TileGeometry }
  | { key: string; ok: false; error: string };

// Karo indirme, çözme ve geometri üretimi burada, oyun döngüsünü durdurmadan yapılır.
self.onmessage = async (event: MessageEvent<TileRequest>) => {
  const { key, url } = event.data;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`karo indirilemedi (${response.status})`);
    const geometry = buildTileGeometry((await response.json()) as Tile, key);
    const message: TileResponse = { key, ok: true, geometry };
    self.postMessage(message, transferables(geometry));
  } catch (error) {
    const message: TileResponse = { key, ok: false, error: error instanceof Error ? error.message : String(error) };
    self.postMessage(message);
  }
};
