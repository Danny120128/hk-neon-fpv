import {Config} from '@remotion/cli/config';

// 只影响 Remotion Studio 与 npx remotion 命令；出片脚本 scripts/render.mjs 自带全部参数
Config.setEntryPoint('src/index.ts');
Config.setVideoImageFormat('png');
Config.setChromiumOpenGlRenderer('angle');
Config.setDelayRenderTimeoutInMilliseconds(1_800_000);
Config.setConcurrency(1);
Config.setOverwriteOutput(true);
