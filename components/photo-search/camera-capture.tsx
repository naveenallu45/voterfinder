"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, RotateCcw, Search, SwitchCamera, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  onConfirm: (file: File) => void;
  disabled?: boolean;
};

export function CameraCapture({ onConfirm, disabled }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [mode, setMode] = useState<"idle" | "camera" | "preview">("idle");
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [videoReady, setVideoReady] = useState(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setVideoReady(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [stopCamera, previewUrl]);

  // Attach stream after <video> mounts — avoids black/blank preview.
  useEffect(() => {
    if (mode !== "camera") return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;

    setVideoReady(false);
    video.srcObject = stream;
    video.muted = true;
    video.setAttribute("playsinline", "true");
    video.setAttribute("webkit-playsinline", "true");

    const markReady = () => {
      setVideoReady(true);
      void video.play().catch(() => undefined);
    };

    if (video.readyState >= 2) {
      markReady();
    } else {
      video.addEventListener("loadeddata", markReady, { once: true });
      video.addEventListener("loadedmetadata", markReady, { once: true });
    }
    void video.play().catch(() => undefined);

    return () => {
      video.removeEventListener("loadeddata", markReady);
      video.removeEventListener("loadedmetadata", markReady);
    };
  }, [mode, facingMode]);

  async function openCamera(facing: "environment" | "user" = facingMode) {
    setError(null);
    setVideoReady(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera is not supported in this browser.");
      return;
    }
    stopCamera();
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }
      streamRef.current = stream;
      setFacingMode(facing);
      setMode("camera");
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setError("Camera permission denied. Allow camera access and try again.");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setError("No camera was found on this device.");
      } else {
        setError("Unable to open the camera.");
      }
      setMode("idle");
    }
  }

  function capture() {
    const video = videoRef.current;
    if (!video || !videoReady) {
      setError("Camera is still starting. Wait a moment and try again.");
      return;
    }
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    if (width < 2 || height < 2) {
      setError("Camera preview is not ready yet.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Front camera preview feels mirrored; un-mirror so ArcFace matches roll photos
    if (facingMode === "user") {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError("Failed to capture photo.");
          return;
        }
        const file = new File([blob], `capture-${Date.now()}.jpg`, {
          type: "image/jpeg",
        });
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const url = URL.createObjectURL(blob);
        setPreviewFile(file);
        setPreviewUrl(url);
        stopCamera();
        setMode("preview");
      },
      "image/jpeg",
      0.95
    );
  }

  function onUpload(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      setError("Unsupported image type. Use JPG, PNG, or WEBP.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Image exceeds 10 MB limit.");
      return;
    }
    setError(null);
    stopCamera();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setMode("preview");
  }

  function retake() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFile(null);
    void openCamera(facingMode);
  }

  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFile(null);
    setMode("idle");
    stopCamera();
  }

  return (
    <div className="space-y-4">
      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {mode === "idle" ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-white px-6 py-14 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-border bg-muted">
            <Camera className="h-6 w-6 text-muted-foreground" />
          </div>
          <p className="text-base font-medium">Capture or upload a photo</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Camera access is requested only after you click Open Camera.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button onClick={() => void openCamera()} disabled={disabled}>
              <Camera className="h-4 w-4" />
              Open Camera
            </Button>
            <label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                className="hidden"
                disabled={disabled}
                onChange={(e) => onUpload(e.target.files)}
              />
              <span className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 text-sm font-medium hover:bg-muted">
                <ImagePlus className="h-4 w-4" />
                Upload Photo
              </span>
            </label>
          </div>
        </div>
      ) : null}

      {mode === "camera" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-zinc-900">
          <div className="relative aspect-[3/4] w-full bg-zinc-900 sm:aspect-video">
            {!videoReady ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-zinc-900 text-sm text-white/80">
                <Camera className="h-6 w-6 animate-pulse" />
                Starting camera…
              </div>
            ) : null}
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`h-full w-full object-cover ${
                facingMode === "user" ? "scale-x-[-1]" : ""
              } ${videoReady ? "opacity-100" : "opacity-0"}`}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-3">
            <Button variant="secondary" onClick={clearPreview}>
              <X className="h-4 w-4" />
              Close
            </Button>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() =>
                  void openCamera(facingMode === "environment" ? "user" : "environment")
                }
              >
                <SwitchCamera className="h-4 w-4" />
                Flip
              </Button>
              <Button onClick={capture} disabled={!videoReady}>
                <Camera className="h-4 w-4" />
                Capture
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {mode === "preview" && previewUrl && previewFile ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewUrl}
            alt="Captured preview"
            className="mx-auto max-h-[420px] w-full object-contain bg-muted"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3">
            <Button variant="secondary" onClick={retake}>
              <RotateCcw className="h-4 w-4" />
              Retake
            </Button>
            <Button
              disabled={disabled}
              onClick={() => onConfirm(previewFile)}
            >
              <Search className="h-4 w-4" />
              Search with Photo
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
