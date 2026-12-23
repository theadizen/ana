import { useCallback, useRef, useState } from 'react';
import anaVideoSrc from './assets/Ana_coding.mp4';
import { BengaliFinale } from './components/BengaliFinale';
import { ParticleVideo, type ExperiencePhase } from './components/ParticleVideo';
import { StartOverlay } from './components/StartOverlay';

export function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [phase, setPhase] = useState<ExperiencePhase>('ready');
  const [needsRetry, setNeedsRetry] = useState(false);

  const handleStart = useCallback(() => {
    const video = videoRef.current;
    if (!video || phase !== 'ready') return;

    // Must run synchronously inside the tap gesture to unlock unmuted audio
    video.muted = false;
    video.volume = 1;
    video.currentTime = 0;

    const playPromise = video.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          video.muted = false;
          video.volume = 1;
          setNeedsRetry(false);
          setPhase('playing');
        })
        .catch(() => {
          // Never continue silently if audio playback fails
          video.pause();
          setNeedsRetry(true);
        });
    } else {
      setNeedsRetry(false);
      setPhase('playing');
    }
  }, [phase]);

  const handleVideoEnded = useCallback(() => {
    setPhase('dissolving');
  }, []);

  const handleDissolveComplete = useCallback(() => {
    setPhase('finale');
  }, []);

  return (
    <main className="stage-root">
      <ParticleVideo
        videoRef={videoRef}
        videoSrc={anaVideoSrc}
        phase={phase}
        onEnded={handleVideoEnded}
        onDissolveComplete={handleDissolveComplete}
      />

      <StartOverlay
        visible={phase === 'ready'}
        needsRetry={needsRetry}
        onStart={handleStart}
      />

      <BengaliFinale active={phase === 'finale'} />
    </main>
  );
}

export default App;
