import { useEffect, useRef } from 'react';
import vertShaderSource from '../shaders/particles.vert?raw';
import fragShaderSource from '../shaders/particles.frag?raw';

export type ExperiencePhase = 'ready' | 'playing' | 'dissolving' | 'finale';

interface ParticleVideoProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoSrc: string;
  phase: ExperiencePhase;
  onEnded: () => void;
  onDissolveComplete: () => void;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext,
  vertSource: string,
  fragSource: string
): WebGLProgram | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSource);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSource);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

// Deterministic fast PRNG so jittered particle distribution is stable across renders
function mulberry32(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function ParticleVideo({
  videoRef,
  videoSrc,
  phase,
  onEnded,
  onDissolveComplete,
}: ParticleVideoProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<ExperiencePhase>(phase);
  const dissolveStartRef = useRef<number>(0);
  const dissolveNotifiedRef = useRef<boolean>(false);
  const endedNotifiedRef = useRef<boolean>(false);
  const onEndedRef = useRef(onEnded);

  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    const prev = phaseRef.current;
    phaseRef.current = phase;
    if (phase === 'playing' && prev !== 'playing') {
      dissolveNotifiedRef.current = false;
      endedNotifiedRef.current = false;
    } else if (phase === 'dissolving' && prev !== 'dissolving') {
      dissolveStartRef.current = performance.now();
      dissolveNotifiedRef.current = false;
    }
  }, [phase]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.setAttribute('webkit-playsinline', 'true');
    video.setAttribute('x5-playsinline', 'true');
  }, [videoRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });

    if (!gl) return;

    const program = createProgram(gl, vertShaderSource, fragShaderSource);
    if (!program) return;

    gl.useProgram(program);

    const isMobile =
      window.innerWidth < 768 ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && window.innerWidth < 1024);

    // ~118k dense particles on mobile, ~260k on desktop
    const cols = isMobile ? 460 : 680;
    const rows = isMobile ? 258 : 382;
    const particleCount = cols * rows;
    const pointScale = isMobile ? 1.38 : 1.92;

    // Interleaved vertex data: [u, v, seedX, seedY, seedZ]
    const vertexData = new Float32Array(particleCount * 5);
    const rand = mulberry32(20261223);
    let offset = 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const u = Math.min(0.998, Math.max(0.002, (c + 0.5 + (rand() - 0.5) * 0.75) / cols));
        const v = Math.min(0.998, Math.max(0.002, (r + 0.5 + (rand() - 0.5) * 0.75) / rows));
        vertexData[offset++] = u;
        vertexData[offset++] = v;
        vertexData[offset++] = rand();
        vertexData[offset++] = rand();
        vertexData[offset++] = rand();
      }
    }

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertexData, gl.STATIC_DRAW);

    const stride = 5 * 4;
    const aUvLoc = gl.getAttribLocation(program, 'a_uv');
    const aSeedLoc = gl.getAttribLocation(program, 'a_seed');

    gl.enableVertexAttribArray(aUvLoc);
    gl.vertexAttribPointer(aUvLoc, 2, gl.FLOAT, false, stride, 0);

    gl.enableVertexAttribArray(aSeedLoc);
    gl.vertexAttribPointer(aSeedLoc, 3, gl.FLOAT, false, stride, 2 * 4);

    // Uniform locations
    const uVideoTexLoc = gl.getUniformLocation(program, 'u_videoTex');
    const uHasVideoFrameLoc = gl.getUniformLocation(program, 'u_hasVideoFrame');
    const uTimeLoc = gl.getUniformLocation(program, 'u_time');
    const uFormationLoc = gl.getUniformLocation(program, 'u_formation');
    const uDissolveLoc = gl.getUniformLocation(program, 'u_dissolve');
    const uStageScaleLoc = gl.getUniformLocation(program, 'u_stageScale');
    const uResolutionLoc = gl.getUniformLocation(program, 'u_resolution');
    const uTexelStepLoc = gl.getUniformLocation(program, 'u_texelStep');
    const uDprLoc = gl.getUniformLocation(program, 'u_dpr');
    const uPointScaleLoc = gl.getUniformLocation(program, 'u_pointScale');

    // Create live video texture
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255])
    );

    gl.uniform1i(uVideoTexLoc, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1);

    let dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    let stageScaleX = 1;
    let stageScaleY = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const cssW = window.innerWidth;
      const cssH = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(cssW * dpr));
      canvas.height = Math.max(1, Math.floor(cssH * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);

      const canvasAspect = cssW / Math.max(1, cssH);
      const videoAspect = 16 / 9;

      if (canvasAspect < videoAspect) {
        // Portrait mobile: keep exact 16:9 horizontal eye stage centered cleanly
        stageScaleX = 1.0;
        stageScaleY = canvasAspect / videoAspect;
      } else {
        // Desktop / landscape: centered 16:9 stage with gentle breathing space
        stageScaleY = 0.88;
        stageScaleX = stageScaleY * (videoAspect / canvasAspect);
        if (stageScaleX > 0.92) {
          const factor = 0.92 / stageScaleX;
          stageScaleX *= factor;
          stageScaleY *= factor;
        }
      }
    };

    resize();
    window.addEventListener('resize', resize);

    let hasVideoFrame = 0;
    let colorBlend = 0;
    let lastUploadedTime = -1;
    let pendingRvfcFrame = false;
    let rvfcId = 0;

    type VideoWithRvfc = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };
    const rVfcVideo = video as VideoWithRvfc;

    const scheduleNextVideoFrame = () => {
      if (typeof rVfcVideo.requestVideoFrameCallback === 'function') {
        rvfcId = rVfcVideo.requestVideoFrameCallback(() => {
          pendingRvfcFrame = true;
          if (phaseRef.current !== 'finale') {
            scheduleNextVideoFrame();
          }
        });
      }
    };
    scheduleNextVideoFrame();

    const startPerf = performance.now();
    let rafId = 0;

    const render = (now: number) => {
      const currentPhase = phaseRef.current;

      if (currentPhase === 'finale') {
        gl.clear(gl.COLOR_BUFFER_BIT);
        return;
      }

      // Upload live video frame onto GPU only when a fresh frame is available
      if (
        (currentPhase === 'playing' || (hasVideoFrame === 0 && video.readyState >= 2)) &&
        video.readyState >= 2
      ) {
        const shouldUpload =
          hasVideoFrame === 0 ||
          pendingRvfcFrame ||
          video.currentTime !== lastUploadedTime;

        if (shouldUpload) {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
          lastUploadedTime = video.currentTime;
          pendingRvfcFrame = false;
          hasVideoFrame = 1;
        }
      }

      // Compute 3.6s multiverse dust formation (0 -> 1) and 1.3s dissolve (0 -> 1)
      let formation = 0;
      let dissolve = 0;
      const videoDuration =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;

      if (currentPhase === 'playing') {
        const formationDuration =
          videoDuration > 0 ? Math.min(3.6, videoDuration * 0.35) : 3.6;
        const elapsedForm = Math.max(0, video.currentTime) / formationDuration;
        formation = Math.min(1, elapsedForm);

        if (
          !endedNotifiedRef.current &&
          (video.ended ||
            (videoDuration > 0 && video.currentTime >= videoDuration - 0.01 && video.paused))
        ) {
          endedNotifiedRef.current = true;
          onEndedRef.current();
        }
      } else if (currentPhase === 'dissolving') {
        formation = 1;
        const sinceEnd = Math.max(0, now - dissolveStartRef.current);
        if (sinceEnd > 350) {
          const dNorm = Math.min(1, (sinceEnd - 350) / 1300);
          dissolve = dNorm;
        }
        if (sinceEnd >= 1550 && !dissolveNotifiedRef.current) {
          dissolveNotifiedRef.current = true;
          onDissolveComplete();
        }
      }

      if (hasVideoFrame > 0 && colorBlend < 1) {
        colorBlend = Math.min(1, colorBlend + 0.045);
      }

      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniform1f(uHasVideoFrameLoc, colorBlend);
      gl.uniform1f(uTimeLoc, (now - startPerf) * 0.001);
      gl.uniform1f(uFormationLoc, formation);
      gl.uniform1f(uDissolveLoc, dissolve);
      gl.uniform2f(uStageScaleLoc, stageScaleX, stageScaleY);
      gl.uniform2f(uResolutionLoc, canvas.width, canvas.height);
      gl.uniform2f(
        uTexelStepLoc,
        video.videoWidth > 0 ? 1.5 / video.videoWidth : 1 / 640,
        video.videoHeight > 0 ? 1.5 / video.videoHeight : 1 / 360
      );
      gl.uniform1f(uDprLoc, dpr);
      gl.uniform1f(uPointScaleLoc, pointScale);

      gl.drawArrays(gl.POINTS, 0, particleCount);

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      if (rvfcId && typeof rVfcVideo.cancelVideoFrameCallback === 'function') {
        rVfcVideo.cancelVideoFrameCallback(rvfcId);
      }
      gl.deleteTexture(texture);
      gl.deleteBuffer(vbo);
      gl.deleteProgram(program);
    };
  }, [onDissolveComplete, videoRef]);

  return (
    <>
      <canvas ref={canvasRef} className="particle-canvas" aria-hidden="true" />
      <video
        ref={videoRef}
        className="hidden-video-source"
        src={videoSrc}
        preload="auto"
        playsInline
        controls={false}
        loop={false}
        disablePictureInPicture
        disableRemotePlayback
        onEnded={() => {
          if (!endedNotifiedRef.current) {
            endedNotifiedRef.current = true;
            onEnded();
          }
        }}
        tabIndex={-1}
        aria-hidden="true"
      />
    </>
  );
}
