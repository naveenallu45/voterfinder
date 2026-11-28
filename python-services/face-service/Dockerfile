# Face / PDF service — NOT for Vercel (bundle >> 500MB).
# Deploy on Railway / Render / Fly / any Docker host.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8001 \
    FACE_MODEL=ArcFace \
    FACE_DETECTOR=insightface \
    INSIGHTFACE_PACK=buffalo_l

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
      libgl1 \
      libglib2.0-0 \
      libgomp1 \
      curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-prod.txt requirements-core.txt ./
RUN pip install --upgrade pip \
 && pip install -r requirements-prod.txt

COPY . .

# Pre-warm InsightFace models into the image layer (optional first-boot download otherwise)
RUN python - <<'PY' || true
from insightface.app import FaceAnalysis
app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
app.prepare(ctx_id=-1, det_size=(640, 640))
print("buffalo_l ready")
PY

EXPOSE 8001

HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/health" || exit 1

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8001} --workers 1"]
