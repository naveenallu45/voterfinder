# Voter Finder

Private full-stack application for searching electoral roll voters by name, voter ID, house number, ward, or face photo.

Built as a single project suitable for one VPS:

- **Next.js** (App Router) — UI + API
- **PostgreSQL + Prisma + pgvector** — voter data and ArcFace embeddings
- **Python FastAPI service** (localhost only) — PDF/OCR/OpenCV/DeepFace

The database starts **empty**. There is no sample or demo data.

---

## Architecture

```
Browser
  └─ Next.js (port 3000)
       ├─ Prisma → PostgreSQL (+ pgvector)
       ├─ Neon Object Storage bucket `voterfinderimages` (or local storage/)
       └─ HTTP → Python face-service (127.0.0.1:8001)
                    ├─ PyMuPDF / OCR
                    ├─ OpenCV / Pillow
                    └─ DeepFace (ArcFace)
```

The Python service must bind to **127.0.0.1** only and must not be exposed publicly.

Background PDF import: Next.js creates an `ImportJob`, then asks the Python service to process the PDF. The Python service updates job progress directly in PostgreSQL while Next.js polls `/api/import/[id]`.

---

## Requirements

### macOS (development)

- Node.js 20+ (18+ may work)
- Python **3.10–3.12 recommended** (DeepFace/TensorFlow may not support newer Python yet)
- PostgreSQL 14+ with [pgvector](https://github.com/pgvector/pgvector)
- Tesseract OCR (optional but recommended), with `eng` + `tel` language packs
- Camera-capable browser for photo search

### Ubuntu VPS (production)

Same stack. Example packages:

```bash
sudo apt update
sudo apt install -y postgresql postgresql-contrib build-essential \
  python3-venv python3-pip tesseract-ocr tesseract-ocr-eng tesseract-ocr-tel \
  libgl1
```

Install pgvector for your PostgreSQL version (see pgvector docs), then:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

---

## 1. Clone / open project

```bash
cd voterfinder
```

## 2. Node dependencies

```bash
npm install
npm run setup:storage
```

## 3. Environment

Create a `.env` file with:

```env
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/voterfinder?schema=public"
AUTH_SECRET="paste-output-of-openssl-rand-base64-32"
ADMIN_USERNAME="admin"
ADMIN_PASSWORD="choose-a-strong-password"
NEON_STORAGE_BUCKET="voterfinderimages"
AWS_ACCESS_KEY_ID=""
AWS_SECRET_ACCESS_KEY=""
AWS_ENDPOINT_URL_S3=""
AWS_REGION=""
APP_STORAGE_PATH="./storage"
FACE_SERVICE_URL="http://127.0.0.1:8001"
FACE_MODEL="ArcFace"
FACE_MATCH_THRESHOLD=0.40
OCR_LANGUAGES="eng,tel"
MAX_PDF_SIZE_MB=100
MAX_IMAGE_SIZE_MB=10
```

On first successful login bootstrap, if no admin user exists, the app creates one from `ADMIN_USERNAME` / `ADMIN_PASSWORD`.

## 4. PostgreSQL + migrations

Create a database:

```bash
createdb voterfinder
```

Enable pgvector (as a superuser):

```bash
psql voterfinder -c 'CREATE EXTENSION IF NOT EXISTS vector;'
```

Apply Prisma migrations:

```bash
npx prisma migrate deploy
npx prisma generate
```

For local iteration you can also use:

```bash
npx prisma migrate dev
```

### pgvector notes

- Embeddings are stored in `voters.face_embedding` as `vector(512)` (ArcFace).
- Similarity uses cosine distance (`<=>`).
- For ~2,000 voters, exact scan is fine. After larger growth, optionally add an IVFFlat index (documented in the SQL migration comments).

## 5. Python face / PDF service

Prefer Python 3.10–3.12:

```bash
cd python-services/face-service
python3.12 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

First DeepFace/ArcFace run downloads model weights (internet required once).

Start the service (localhost only):

```bash
uvicorn main:app --host 127.0.0.1 --port 8001
```

Or from the project root (uses system `python3`):

```bash
npm run face-service
```

Health check:

```bash
curl http://127.0.0.1:8001/health
```

### OCR setup

**Tesseract (default)**

```bash
# macOS
brew install tesseract tesseract-lang

# Ubuntu
sudo apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-tel
```

**PaddleOCR (optional)**

```bash
pip install paddlepaddle paddleocr
```

If both are present, the service prefers PaddleOCR and falls back to Tesseract.

### ArcFace / DeepFace

- Model name: `ArcFace` (configurable via `FACE_MODEL`)
- Detector backend: `opencv` (override with `FACE_DETECTOR`)
- Embedding dimension: **512**
- The same model/config is used for PDF import photos and camera/upload search

## 6. Start Next.js

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and sign in.

Production:

```bash
npm run build
npm start
```

---

## Using the app

1. Sign in with the admin credentials.
2. Open **Import PDF** and upload your electoral roll PDF.
3. Watch live progress (pages, voters, photos, faces, embeddings).
4. Search on **Voter Finder** by name / voter ID / house number / ward.
5. Use **Photo Search** to capture or upload a face and rank similar voters.
6. Open a voter profile and verify details manually.

Photo matches are **suggestions only** — always verify identity manually.

---

## API overview

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/auth/login` | Login |
| POST | `/api/auth/logout` | Logout |
| GET | `/api/voters?q=&ward=&page=&limit=` | Search voters |
| GET | `/api/voters/[id]` | Voter detail |
| GET | `/api/wards` | Ward list |
| POST | `/api/photo-search` | Face similarity search |
| POST | `/api/import` | Upload PDF + start job |
| GET | `/api/import/[id]` | Import progress |
| GET | `/api/import/history` | Import history |
| GET | `/api/import/[id]/errors` | Import errors |
| GET | `/api/images/[...path]` | Authenticated image serving |
| GET | `/api/settings/status` | Live system status |

Python service (localhost):

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Health + capability flags |
| POST | `/detect` | Face detection |
| POST | `/embed` | ArcFace embedding |
| POST | `/compare` | Compare two embeddings |
| POST | `/import/start` | Start PDF import job |

---

## Storage (Neon Object Storage)

Default bucket: **`voterfinderimages`**

Add these to `.env` (same for local and production):

```env
NEON_STORAGE_BUCKET="voterfinderimages"
AWS_ACCESS_KEY_ID="..."
AWS_SECRET_ACCESS_KEY="..."
AWS_ENDPOINT_URL_S3="https://br-....storage....aws.neon.tech"
AWS_REGION="ap-southeast-1"
```

Create the bucket in Neon Console / CLI:

```bash
neon buckets create voterfinderimages
# or: neon deploy after declaring the bucket in neon.ts
neon env pull   # writes AWS_* into .env
```

Object keys:

```
pdfs/original/...
voters/images/...
voters/thumbnails/...
temp/search/...
```

If AWS_* is empty, the app falls back to local `./storage`. Images are always served through authenticated `/api/images/...` (private).

---

## Security notes

- Session cookies are HTTP-only (`jose` JWT)
- Passwords hashed with bcrypt
- Middleware protects pages and APIs
- Rate limiting on login, import, and photo search
- Upload magic-byte validation + size limits
- Path traversal protection on storage keys
- Python service intended for localhost only
- Camera search photos are not kept unless `KEEP_SEARCH_PHOTOS=true`

---

## PDF parser tuning

The PDF pipeline is modular (`python-services/face-service/pdf_processor.py`).

It does **not** assume a fixed layout. After you upload a real PDF, tune:

- EPIC / name / house / ward regexes
- record splitting heuristics
- photo pairing logic

Failed pages/records are logged in `import_errors` without aborting the whole job.

---

## Deploy (Vercel + Docker face service)

**Next.js (Vercel)**  
- Project **Root Directory** = repo root (`.` / blank), **not** `python-services/face-service`.
- Set env vars in Vercel (`DATABASE_URL`, `AUTH_SECRET`, Neon storage, `FACE_SERVICE_URL` → your public face-service HTTPS URL).
- Face / PDF / InsightFace **cannot** run on Vercel (bundle ≫ 500MB).

**Face service (Railway / Render / Fly)**  
- Use `python-services/face-service/Dockerfile`.
- Expose port `8001`, set the same DB + storage env vars.
- Point Vercel `FACE_SERVICE_URL` at that service.

---

## Production (Ubuntu VPS) sketch

1. Install Node, Python 3.12 venv, PostgreSQL + pgvector, Tesseract.
2. Clone repo, configure `.env`, run migrations, `npm run build`.
3. Run Python service under systemd on `127.0.0.1:8001`.
4. Run Next.js with `npm start` (or PM2) behind Nginx/Caddy TLS.
5. Do **not** proxy port 8001 publicly.
6. Restrict access (VPN / basic auth at reverse proxy / firewall) as needed.

Example systemd unit for the face service:

```ini
[Unit]
Description=VoterFinder Face Service
After=network.target postgresql.service

[Service]
WorkingDirectory=/opt/voterfinder/python-services/face-service
ExecStart=/opt/voterfinder/python-services/face-service/.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8001
Restart=always
User=www-data

[Install]
WantedBy=multi-user.target
```

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `DATABASE_URL is not configured` | Set it in `.env` |
| Login fails / AUTH_SECRET error | Set a long `AUTH_SECRET` |
| Import says Python service unavailable | Start face-service on 8001; check `/health` |
| No face detected | Use a clear, single-person photo |
| OCR empty on scanned PDF | Install Tesseract + `tel`/`eng` packs |
| DeepFace/TF install fails | Use Python 3.10–3.12 venv |
| Empty UI | Expected until you import a real PDF |

---

## Scripts

```bash
npm run dev            # Next.js development
npm run build          # Production build
npm run start          # Production server
npm run typecheck      # TypeScript
npm run lint           # ESLint
npm run db:migrate     # prisma migrate deploy
npm run face-service   # start Python service
npm run setup:storage  # create storage folders
```

---

## License / data

This software handles sensitive personal data. Deploy privately, control access, and follow applicable electoral / privacy rules for your jurisdiction.
