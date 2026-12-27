import {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill, cancelRender, continueRender, delayRender, useCurrentFrame} from 'remotion';
import {Film} from '../engine/film';
import {cameraAt} from '../film/path';
import {FPS, T} from '../film/timeline';

export type ScaleCheckProps = {
  width: number;
  height: number;
  /** 每个输出像素拆成 split×split 个采样点，各自单独曝光、显影，再取平均 */
  split: number;
  /** 每次曝光的子帧数 */
  samples: number;
};

let film: Film | null = null;

/**
 * 只给 npm run check:scale 用。镜头和时钟停住，没有运动模糊；
 * 1080p 用 split=2，四个采样点正好落在 4K 的四个像素中心——"1080p 的一个像素"与"4K 缩回来的一个像素"逐采样对应，
 * 剩下的差别只可能来自没按分辨率缩放的尺寸。
 */
export const ScaleCheck: React.FC<ScaleCheckProps> = ({width, height, split, samples}) => {
  const frame = useCurrentFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const handle = delayRender(`缩放检查 第 ${frame} 帧`);
    try {
      film ??= new Film(document.createElement('canvas'), {width, height, base: samples, max: samples});
      const at = frame / FPS;
      const sum = new Float32Array(width * height * 4);
      for (let k = 0; k < split * split; k++) {
        const aa: [number, number] = [((k % split) + 0.5) / split - 0.5, (Math.floor(k / split) + 0.5) / split - 0.5];
        film.render(frame, {samples, aa, first: k * samples, ...(at < T.release ? {at, view: cameraAt(at)} : {})});
        const {pixels} = film.read();
        for (let i = 0; i < sum.length; i++) sum[i] += pixels[i];
      }
      const img = new ImageData(width, height);
      for (let i = 0; i < sum.length; i++) img.data[i] = sum[i] / (split * split);
      ref.current?.getContext('2d', {willReadFrequently: true, alpha: false})?.putImageData(img, 0, 0);
      console.log(`[scale] ${frame} gpu=${Math.round(film.gpuBytes / 2 ** 20)}`);
      continueRender(handle);
    } catch (e) {
      cancelRender(e);
    }
  }, [frame, width, height, split, samples]);
  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      <canvas ref={ref} width={width} height={height} style={{width, height, display: 'block'}} />
    </AbsoluteFill>
  );
};
