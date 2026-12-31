import { IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { S } from '../../i18n';
import { codeIn } from '../../lib/production-scan';
import { qrReader } from '../../lib/qr-reader';

const t = S.prod.scan;
const EVERY_MS = 160;
const WIDEST = 900;

type Problem = 'denied' | 'none' | 'insecure' | 'failed';
const problemOf = (e: unknown): Problem => {
  const name = e instanceof Error || e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none';
  return 'failed';
};

/** امسح: the camera over the whole screen. A card's code opens its page here in the app, whatever its address says. */
export function ScanCameraRoute() {
  const navigate = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    let gone = false;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    /** Goes up whenever the camera stops, so whatever was still on its way is dropped. */
    let turn = 0;
    const canvas = document.createElement('canvas');

    const stop = () => {
      turn++;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };
    const start = async () => {
      stop();
      const mine = turn;
      if (!navigator.mediaDevices?.getUserMedia) return setProblem('insecure');
      try {
        const [opened, read] = await Promise.all([
          navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }),
          qrReader(),
        ]);
        if (mine !== turn) return opened.getTracks().forEach((track) => track.stop());
        stream = opened;
        setProblem(null);
        const el = video.current!;
        el.srcObject = opened;
        // A browser that waits for a tap shows the picture anyway once it can.
        void el.play()?.catch(() => undefined);
        const look = async () => {
          let text: string | null = null;
          if (el.videoWidth > 0) {
            const scale = Math.min(1, WIDEST / el.videoWidth);
            canvas.width = Math.round(el.videoWidth * scale);
            canvas.height = Math.round(el.videoHeight * scale);
            canvas
              .getContext('2d', { willReadFrequently: true })!
              .drawImage(el, 0, 0, canvas.width, canvas.height);
            text = await read(canvas).catch(() => null);
          }
          if (mine !== turn) return;
          const code = text && codeIn(text);
          if (code) {
            stop();
            navigator.vibrate?.(80);
            navigate(`/c/${code}`, { replace: true });
            return;
          }
          if (text) setWrong(true);
          timer = window.setTimeout(() => void look(), EVERY_MS);
        };
        void look();
      } catch (e) {
        if (mine === turn) setProblem(problemOf(e));
      }
    };
    const seen = () => {
      if (document.hidden) stop();
      else if (!gone) void start();
    };
    if (!document.hidden) void start();
    document.addEventListener('visibilitychange', seen);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', seen);
      stop();
    };
  }, [navigate]);

  return (
    <div className="sc-cam">
      {!problem && (
        <>
          <video ref={video} playsInline muted aria-label={t.title} />
          <div className="fr" />
        </>
      )}
      <header>
        <b>{t.title}</b>
        <button type="button" aria-label={S.common.close} onClick={() => navigate('/production')}>
          <IconX size={24} aria-hidden />
        </button>
      </header>
      <footer>
        <p role="status">{problem ? t.problem[problem] : wrong ? t.wrong : t.aim}</p>
        <Link to="/production" className="ds-btn">
          {t.type}
        </Link>
      </footer>
    </div>
  );
}
