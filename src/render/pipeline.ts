import * as THREE from 'three/webgpu';
import { mrt, normalView, output, pass, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { QUALITY, type Quality } from '../config/quality';

export interface FramePipeline {
  render(): void;
  dispose(): void;
}

/** Bloom yalnızca gerçekten parlak yüzeylerden (stop lambası, güneş yansıması, gökyüzü) taşsın. */
const BLOOM = { strength: 0.16, radius: 0.5, threshold: 3 };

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

  if (settings.ambientOcclusion) {
    // Ortam gölgelemesi derinlik ve yüzey yönüne bakar; ikisi sahneyle aynı geçişte yazılır.
    scenePass.setMRT(mrt({ output, normal: normalView }));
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

  pipeline.outputNode = settings.bloom ? color.add(bloom(color, BLOOM.strength, BLOOM.radius, BLOOM.threshold)) : color;

  return {
    render: () => pipeline.render(),
    dispose: () => {
      scenePass.dispose();
      pipeline.dispose();
    },
  };
}
