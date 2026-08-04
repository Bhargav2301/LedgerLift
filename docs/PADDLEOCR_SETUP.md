# PaddleOCR setup for LedgerLift

LedgerLift uses PaddleOCR PP-StructureV3 only when both production environment
variables below are configured:

- `PADDLEOCR_BASE_URL`
- `PADDLEOCR_AUTH_TOKEN`

Without both values, scanned pages stay in the browser and use Tesseract.js.
Native-text PDFs bypass OCR.

## 1. Prepare a private OCR host

Use a Linux server or Windows 11 with WSL2. For the live LedgerLift site, the
server must be reachable through a public HTTPS URL. `localhost` works only
while testing a local LedgerLift checkout.

Create an isolated Python environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
```

Install one PaddlePaddle inference engine.

CPU:

```bash
python -m pip install paddlepaddle==3.2.0 \
  -i https://www.paddlepaddle.org.cn/packages/stable/cpu/
```

NVIDIA GPU with a driver suitable for CUDA 12.6:

```bash
python -m pip install paddlepaddle-gpu==3.2.0 \
  -i https://www.paddlepaddle.org.cn/packages/stable/cu126/
```

Install PaddleOCR document parsing and PaddleX serving:

```bash
python -m pip install "paddleocr[doc-parser]==3.6.0"
paddlex --install serving
```

Verify the installation:

```bash
python -c "import paddle; print(paddle.__version__)"
paddleocr pp_structurev3 -i ./sample-scan.png \
  --use_doc_orientation_classify True \
  --use_doc_unwarping True \
  --use_textline_orientation True
```

Use a synthetic or non-sensitive sample for this first test.

## 2. Start PP-StructureV3 serving

GPU:

```bash
paddlex --serve --pipeline PP-StructureV3 \
  --device gpu:0 \
  --host 127.0.0.1 \
  --port 8080
```

CPU:

```bash
paddlex --serve --pipeline PP-StructureV3 \
  --device cpu \
  --host 127.0.0.1 \
  --port 8080
```

The inference operation is `POST /layout-parsing`. The first launch downloads
the required models and can take several minutes.

## 3. Put an authenticated HTTPS proxy in front

Do not expose PaddleX port 8080 directly. Configure an HTTPS reverse proxy that:

- forwards to `http://127.0.0.1:8080`;
- accepts requests only when `Authorization: Bearer <token>` matches a long
  random token;
- limits request bodies to about 16 MB;
- uses a read timeout of at least 130 seconds;
- does not write request bodies or base64 page images to access logs.

LedgerLift sends one rendered page per request and does not retain the OCR image.
PaddleX itself must also be configured without request-body logging.

## 4. Test the service

Create `test_paddle_service.py`:

```python
import base64
import pathlib
import requests

image = pathlib.Path("sample-scan.png").read_bytes()
response = requests.post(
    "https://ocr.example.com/layout-parsing",
    headers={"Authorization": "Bearer REPLACE_WITH_TOKEN"},
    json={
        "file": base64.b64encode(image).decode("ascii"),
        "fileType": 1,
        "useDocOrientationClassify": True,
        "useDocUnwarping": True,
        "useTextlineOrientation": True,
        "useTableRecognition": True,
        "useFormulaRecognition": False,
        "useChartRecognition": False,
        "formatBlockContent": True,
        "returnMarkdownImages": False,
        "visualize": False,
    },
    timeout=130,
)
response.raise_for_status()
payload = response.json()
print(len(payload["result"]["layoutParsingResults"]))
```

The script should print `1` for a one-page image.

## 5. Activate PaddleOCR in LedgerLift

Set:

```text
PADDLEOCR_BASE_URL=https://ocr.example.com
PADDLEOCR_AUTH_TOKEN=<the same reverse-proxy token>
```

`PADDLEOCR_BASE_URL` must not include `/layout-parsing`; LedgerLift appends that
path. Redeploy LedgerLift after updating the environment.

## 6. Confirm the active engine

1. Sign in to LedgerLift.
2. Upload an image-only PDF in **Bank Statements**.
3. Watch the progress label.
4. Confirm the active engine says `PaddleOCR PP-StructureV3`.
5. Review the reconstructed transactions and running balances.
6. Export only after low-confidence rows have been checked.

If the label says `Tesseract.js`, one of the two environment variables is
missing, the authenticated endpoint is unreachable, or the Paddle service did
not start successfully.
