import { useEffect, useRef, useState } from "react";
import { REGION_BOXES, classifyFrame } from "@/lib/ccu/vision";
import type { VisionSignal } from "@/lib/ccu/types";

type Props = {
  activeKeys: string[];
  latencyMs: number;
  onSignals: (signals: VisionSignal[], latencyMs: number) => void;
};

export function ScanViewport({ activeKeys, latencyMs, onSignals }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onSignalsRef = useRef(onSignals);
  const [live, setLive] = useState(false);
  const [message, setMessage] = useState("Camera is off. Classification runs on the device once a frame is available.");

  useEffect(() => {
    onSignalsRef.current = onSignals;
  }, [onSignals]);

  useEffect(() => {
    if (!live) return;
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;
    let raf = 0;
    let last = 0;
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const streak = { sig: "", n: 0 };
    let published = "";

    const tick = (now: number) => {
      if (stopped) return;
      raf = requestAnimationFrame(tick);
      if (now - last < 70 || !context || video.readyState < 2) return;
      last = now;
      context.drawImage(video, 0, 0, 160, 90);
      const report = classifyFrame(context.getImageData(0, 0, 160, 90));
      const sig = report.signals.map((signal) => signal.key).sort().join("|");
      if (sig === streak.sig) streak.n += 1;
      else {
        streak.sig = sig;
        streak.n = 1;
      }
      const urgent = report.signals.some((signal) => signal.urgent);
      if (!urgent && streak.n < 2) return;
      if (sig === published && streak.n > 2) return;
      published = sig;
      onSignalsRef.current(report.signals, report.latencyMs);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [live]);

  useEffect(() => {
    return () => {
      const stream = videoRef.current?.srcObject;
      if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("This browser has no camera API. Use the examination and monitor entries.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } },
      });
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      setLive(true);
      setMessage("Reading the frame on this device. Color is a suspicion, not a diagnosis.");
    } catch {
      setMessage("Camera permission was denied. Findings can still be entered by you.");
    }
  }

  function stop() {
    const stream = videoRef.current?.srcObject;
    if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setLive(false);
    setMessage("Camera stopped.");
    onSignalsRef.current([], 0);
  }

  return (
    <section className="card overflow-hidden">
      <div className="relative aspect-video bg-bg">
        <video ref={videoRef} className="h-full w-full object-fill" playsInline muted />
        {!live && (
          <div className="absolute inset-0 flex items-end p-4">
            <p className="max-w-sm text-sm text-muted">{message}</p>
          </div>
        )}
        {REGION_BOXES.map((box) => {
          const hot = activeKeys.some((key) => key.includes(box.id) || (box.id.startsWith("leg") && key === "vision.asymmetry.legs"));
          return (
            <div
              key={box.id}
              className="pointer-events-none absolute border"
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
                borderColor: hot ? "var(--color-cyan)" : "transparent",
                background: hot ? "color-mix(in srgb, var(--color-cyan) 12%, transparent)" : "transparent",
              }}
            />
          );
        })}
        <div className="absolute top-3 right-3 rounded-md bg-bg px-2 py-1 text-xs text-cyan">
          {live ? `${latencyMs || "—"} ms` : "on device"}
        </div>
      </div>
      <div className="flex gap-2 p-3">
        {live ? (
          <button type="button" className="tap tap-primary" onClick={stop}>
            Stop camera
          </button>
        ) : (
          <button type="button" className="tap tap-primary" onClick={start}>
            Start LiveScan
          </button>
        )}
      </div>
    </section>
  );
}
