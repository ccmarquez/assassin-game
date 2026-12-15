import { useEffect, useRef, useState } from 'react';
import { fileToDataUrl, videoFrameToDataUrl } from '../lib/image.js';
import { shutter } from '../lib/audio.js';

const liveCameraAvailable = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

/**
 * Take a photo with the live camera (HTTPS/localhost only) or the phone's
 * native camera / photo picker (works everywhere, including plain-HTTP LAN).
 */
export default function CameraCapture({ facing = 'user', value, onChange, square = false, hint }) {
  const videoRef = useRef(null);
  const fileRef = useRef(null);
  const [stream, setStream] = useState(null);
  const [error, setError] = useState('');
  // The front-camera preview is mirrored like a phone's camera app; the saved photo is not.
  const mirror = facing === 'user';

  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);

  useEffect(() => {
    if (stream && videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(() => {});
    }
  }, [stream]);

  async function openCamera() {
    setError('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      });
      setStream(s);
    } catch {
      setError('Camera blocked. Use the button below instead.');
    }
  }

  function snap() {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    shutter();
    onChange(videoFrameToDataUrl(v, { square }));
    stream.getTracks().forEach((t) => t.stop());
    setStream(null);
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      onChange(await fileToDataUrl(file, { square }));
      shutter();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="camera">
      <div className={`camera-frame ${square ? 'square' : ''}`}>
        {stream ? (
          <video ref={videoRef} playsInline muted className={mirror ? 'mirror' : ''} />
        ) : value ? (
          <img src={value} alt="Your capture" />
        ) : (
          <div className="camera-empty">
            <span className="camera-icon">◎</span>
            <span>{hint || 'No photo yet'}</span>
          </div>
        )}
        {stream && <div className="camera-reticle" />}
      </div>

      <div className="camera-actions">
        {stream ? (
          <button type="button" className="btn btn-red" onClick={snap}>
            Snap
          </button>
        ) : (
          <>
            {liveCameraAvailable() && (
              <button type="button" className="btn btn-red" onClick={openCamera}>
                {value ? 'Retake' : 'Open camera'}
              </button>
            )}
            <button
              type="button"
              className={`btn ${liveCameraAvailable() ? 'btn-ghost' : 'btn-red'}`}
              onClick={() => fileRef.current?.click()}
            >
              {liveCameraAvailable() ? 'Use phone camera / upload' : value ? 'Retake photo' : 'Take photo'}
            </button>
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <input ref={fileRef} type="file" accept="image/*" capture={facing} hidden onChange={onFile} />
    </div>
  );
}
