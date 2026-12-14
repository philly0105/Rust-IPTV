"""Writes tests/fixtures/qr.json: known QR encodings that tests/qr.test.brs checks lib/Qr.brs
against. Every case is byte mode, error correction M, versions 1 to 10, as Qr.brs encodes.

    python -m venv out/qrvenv
    out/qrvenv/Scripts/python -m pip install qrcodegen qrcode    (bin/python on macOS/Linux)
    out/qrvenv/Scripts/python scripts/make-qr-fixtures.py

Each matrix comes from Project Nayuki's reference encoder (qrcodegen). The script encodes every
case again with python-qrcode (lincolnloop), using the mask qrcodegen chose, and stops when the
two disagree, so the fixtures don't rest on one library. With the mask left to the encoder,
Qr.brs must pick the mask qrcodegen picks (segno was tried and disagrees with both on byte-mode
data, so it isn't used).
"""

import json
from pathlib import Path

import qrcode
import qrcode.util
from qrcodegen import QrCode, QrSegment

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures" / "qr.json"


def text_of(length, seed):
    alphabet = "abcdefghijklmnopqrstuvwxyz0123456789:/.?=&-_ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    return "".join(alphabet[(i * 7 + seed * 13 + i * i) % len(alphabet)] for i in range(length))


def nayuki(data, mask):
    qr = QrCode.encode_segments([QrSegment.make_bytes(data)], QrCode.Ecc.MEDIUM, 1, 10, mask, False)
    rows = ["".join("1" if qr.get_module(x, y) else "0" for x in range(qr.get_size())) for y in range(qr.get_size())]
    return qr.get_version(), qr.get_mask(), rows


def lincoln_rows(data, version, mask):
    qr = qrcode.QRCode(version=version, error_correction=qrcode.constants.ERROR_CORRECT_M, mask_pattern=mask, border=0)
    qr.add_data(qrcode.util.QRData(data, mode=qrcode.util.MODE_8BIT_BYTE))
    qr.make(fit=False)
    return ["".join("1" if v else "0" for v in row) for row in qr.get_matrix()]


def case(text, mask=-1):
    data = text.encode("utf-8")
    version, chosen, rows = nayuki(data, mask)
    if lincoln_rows(data, version, chosen) != rows:
        raise SystemExit(f"qrcode and qrcodegen disagree on {text!r} with mask {chosen}")
    return {"text": text, "mask": mask, "version": version, "chosenMask": chosen, "rows": rows}


def main():
    cases = [
        case("http://192.168.1.60:8888/123456"),
        case("http://10.0.0.206:8888/004219"),
        case(""),
        case("A"),
        case(text_of(14, 1)),  # the most version 1 holds
        case(text_of(15, 2)),  # one more byte: version 2
        case("Café ☕ 東京"),  # UTF-8 bytes
    ]
    for mask in range(8):
        cases.append(case("http://192.168.1.60:8888/123456", mask))
    # The longest text each version holds (byte mode, level M). Past version 7 the mask is forced:
    # choosing one runs the penalty eight times, which is slow in the interpreter.
    for version, length in [(3, 42), (4, 62), (5, 84), (6, 106), (7, 122)]:
        cases.append(case(text_of(length, version)))
    for version, length, mask in [(8, 152, 2), (9, 180, 5), (10, 213, 6), (9, 170, 3)]:
        cases.append(case(text_of(length, version), mask))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"cases": cases, "tooLong": text_of(214, 12)}, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {len(cases)} cases to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
