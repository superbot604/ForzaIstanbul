import * as THREE from 'three/webgpu';
import { emissive, mrt, normalView, output, pass, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { QUALITY, type Quality } from '../config/quality';

export interface FramePipeline {
  render(): void;
  dispose(): void;
}

/**
 * Bloom yalnızca ışık saçan yüzeylerden (farlar, stop lambaları, pencere ve vitrin ışıkları) taşar:
 * kaynağı sahnenin rengi değil, ayrı yazılan ışıma katmanıdır. Sahnenin renginden alındığında parlak
 * gökyüzü bütün görüntüyü beyaz bir pusla örtüyordu.
 */
const BLOOM = { strength: 0.5, radius: 0.5, threshold: 0.1 };

/**
 * Seçilen kaliteye göre kareyi çizen hattı kurar. Düşük ayarda sahne doğrudan çizilir; Orta ve
 * Yüksek ayarda sahne önce ara belleğe çizilir, üstüne efektler uygulanır. Efektler ton eşlemeden
 * önce, doğrusal ışık değerleriyle çalışır.
 */
export function createFramePipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  quality: Quality,
): FramePipeline {
  const settings = QUALITY[quality];
  if (!settings.bloom && !settings.ambientOcclusion) {
    return { render: () => renderer.render(scene, camera), dispose: () => {} };
  }

  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  let color: THREE.Node<'vec4'>;
  // Ek katmanlar sahneyle aynı geçişte yazılır: bloom için ışıma, ortam gölgelemesi için yüzey yönü.
  scenePass.setMRT(mrt({
    output,
    ...(settings.bloom ? { emissive } : {}),
    ...(settings.ambientOcclusion ? { normal: normalView } : {}),
  }));

  if (settings.ambientOcclusion) {
    // Ortam gölgelemesi derinlik ve yüzey yönüne bakar.
    const depth = scenePass.getTextureNode('depth');
    const normal = scenePass.getTextureNode('normal');
    const occlusion = ao(depth, normal, camera);
    occlusion.resolutionScale = 0.5;
    occlusion.radius.value = 1.2;
    occlusion.thickness.value = 1.5;
    occlusion.samples.value = 12;
    // Az örnekle hesaplanan gölgeleme noktalıdır; derinliğe ve yüzey yönüne bakan bir süzgeçle yumuşatılır.
    // Tür tanımı süzgecin bir vec4 düğümü olduğunu bildirmiyor.
    const smooth = denoise(occlusion.getTextureNode(), depth, normal, camera) as unknown as THREE.Node<'vec4'>;
    const shade = smooth.r;
    color = scenePass.getTextureNode('output').mul(vec4(vec3(shade), 1));
  } else {
    color = scenePass.getTextureNode('output');
  }

  pipeline.outputNode = settings.bloom
    ? color.add(bloom(scenePass.getTextureNode('emissive'), BLOOM.strength, BLOOM.radius, BLOOM.threshold))
    : color;

  return {
    render: () => pipeline.render(),
    dispose: () => {
      scenePass.dispose();
      pipeline.dispose();
    },
  };
}
