import {CalculateMetadataFunction, Composition, Still} from 'remotion';
import {DURATION, FPS} from '../film/timeline';
import {FilmComposition, FilmProps} from './FilmComposition';
import {Probe} from './Probe';
import {ScaleCheck, ScaleCheckProps} from './ScaleCheck';

/** 默认 1080p；REMOTION_RES=4k 时 Studio 与命令行都切到 3840×2160 */
const is4k = /^(4k|uhd|2160p?)$/i.test(process.env.REMOTION_RES ?? '');

const metadata: CalculateMetadataFunction<FilmProps> = ({props}) => ({
  width: props.width,
  height: props.height,
  fps: props.fps,
  durationInFrames: Math.round(DURATION * props.fps),
});

export const Root: React.FC = () => (
  <>
    <Composition
      id="HkNeonFpv"
      component={FilmComposition}
      width={1920}
      height={1080}
      fps={FPS}
      durationInFrames={Math.round(DURATION * FPS)}
      defaultProps={{width: is4k ? 3840 : 1920, height: is4k ? 2160 : 1080, fps: FPS, base: 20, max: 40, requireGpu: false}}
      calculateMetadata={metadata}
    />
    <Still id="Probe" component={Probe} width={64} height={64} />
    <Composition
      id="ScaleCheck"
      component={ScaleCheck}
      width={1920}
      height={1080}
      fps={FPS}
      durationInFrames={Math.round(DURATION * FPS)}
      defaultProps={{width: 1920, height: 1080, split: 2, samples: 1}}
      calculateMetadata={({props}: {props: ScaleCheckProps}) => ({width: props.width, height: props.height})}
    />
  </>
);
