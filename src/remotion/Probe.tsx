import {useEffect, useState} from 'react';
import {AbsoluteFill, continueRender, delayRender} from 'remotion';

export const glRenderer = (gl: WebGL2RenderingContext | null): string => {
  if (!gl) return 'none';
  const e = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
};

/** 只为回答一个问题：这个浏览器的 WebGL2 到底跑在哪块硬件上 */
export const Probe: React.FC = () => {
  const [handle] = useState(() => delayRender('探测 WebGL'));
  useEffect(() => {
    const gl = document.createElement('canvas').getContext('webgl2', {powerPreference: 'high-performance'});
    const ext = ['EXT_color_buffer_float', 'EXT_float_blend', 'OES_texture_float_linear'].filter((x) => !gl?.getExtension(x));
    console.log(`[probe] ${JSON.stringify({renderer: glRenderer(gl), missing: ext})}`);
    continueRender(handle);
  }, [handle]);
  return <AbsoluteFill style={{backgroundColor: '#222'}} />;
};
