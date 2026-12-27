import {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill, Audio, cancelRender, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Film} from '../engine/film';
import {FPS} from '../film/timeline';
import {glRenderer} from './Probe';

export type FilmProps = {
  width: number;
  height: number;
  fps: number;
  /** 常规速度 / 高速爆点的子帧数 */
  base: number;
  max: number;
  /** 为真时，如果 WebGL 落在软件渲染上就直接报错，避免在 GPU 机器上误跑几个小时 */
  requireGpu: boolean;
};

let film: {key: string; film: Film} | null = null;
const getFilm = (p: FilmProps): Film => {
  const key = `${p.width}x${p.height}/${p.base}/${p.max}`;
  if (film?.key === key) return film.film;
  film?.film.r.dispose();
  const canvas = document.createElement('canvas');
  const f = new Film(canvas, {width: p.width, height: p.height, base: p.base, max: p.max});
  const name = glRenderer(f.r.getContext() as WebGL2RenderingContext);
  if (p.requireGpu && /swiftshader|llvmpipe|softpipe|software/i.test(name)) throw new Error(`需要 GPU，但 WebGL 渲染器是：${name}`);
  film = {key, film: f};
  return f;
};

/** 音乐在 14.72 秒进入下一句人声，15 秒硬切会咬字；最后 0.45 秒收掉 */
const FADE: [number, number] = [14.55, 15];

/**
 * 画面与真实时间无关：useCurrentFrame() → 影片帧号 → Film.render()。
 * WebGL 画在离屏画布上，用 readPixels 同步读回（这一步会等 GPU 全部画完），
 * 再贴到页面的 2D 画布，之后才放行截帧——不可能截到半成品。
 */
export const FilmComposition: React.FC<FilmProps> = (props) => {
  const frame = useCurrentFrame();
  const {width, height, fps} = useVideoConfig();
  const ref = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const filmFrame = Math.round((frame * FPS) / fps);
    const handle = delayRender(`渲染第 ${filmFrame} 帧`);
    try {
      const f = getFilm(props);
      const samples = f.render(filmFrame);
      const {pixels, stats} = f.read();
      if (!(stats.max > 0.05) || !(stats.mean > 0.004)) throw new Error(`第 ${filmFrame} 帧是黑帧：均值 ${stats.mean} 峰值 ${stats.max}`);
      const ctx = ref.current?.getContext('2d', {willReadFrequently: true, alpha: false});
      if (!ctx) throw new Error('2D 画布不可用');
      ctx.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, props.width, props.height), 0, 0);
      console.log(`[film] ${filmFrame} samples=${samples} mean=${stats.mean.toFixed(4)}`);
      continueRender(handle);
    } catch (e) {
      cancelRender(e);
    }
  }, [frame, fps, props]);

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      <canvas ref={ref} width={props.width} height={props.height} style={{width, height, display: 'block'}} />
      <Audio
        src={staticFile('bgm.mp3')}
        volume={(f) => interpolate(f / fps, FADE, [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})}
      />
    </AbsoluteFill>
  );
};
