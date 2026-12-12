"""Files on the Modal Volume (or a local folder in development): images, cached PDFs, backups."""
import base64
import io
import os

from .util import ApiError, iso, sha256

ROOT = os.environ.get("ROUNDSHARE_DATA", os.path.abspath("roundshare-data"))
MAX_UPLOAD = 20 * 1024 * 1024

# Set by app.py to the Volume's commit()/reload(); no-ops locally.
hooks = {"commit": lambda: None, "reload": lambda: None}


def path(rel):
    return os.path.join(ROOT, rel)


def write(rel, data):
    full = path(rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    tmp = full + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, full)
    hooks["commit"]()


def read(rel):
    full = path(rel)
    if not os.path.exists(full):
        hooks["reload"]()
    if not os.path.exists(full):
        return None
    with open(full, "rb") as f:
        return f.read()


def remove(rel):
    try:
        os.remove(path(rel))
        return True
    except FileNotFoundError:
        return False


def remove_tree(rel):
    import shutil
    shutil.rmtree(path(rel), ignore_errors=True)


def du(rel=""):
    total = 0
    for base, _, files in os.walk(path(rel)):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(base, f))
            except OSError:
                pass
    return total


# ------------------------------------------------------------ images
def save_image(db, data, uploader):
    """Store an already-resized PNG or JPEG.  Deduplicated by SHA-256.  Returns the image row."""
    if len(data) > MAX_UPLOAD:
        raise ApiError(413, "too_large")
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data))
        fmt = im.format
        w, h = im.size
    except Exception:
        raise ApiError(400, "bad_image")
    if fmt not in ("PNG", "JPEG"):
        # Anything else (e.g. a GIF or WebP from an older browser) is converted once to PNG.
        buf = io.BytesIO()
        im.convert("RGBA").save(buf, "PNG", optimize=True)
        data, fmt = buf.getvalue(), "PNG"
    ext, mime = ("png", "image/png") if fmt == "PNG" else ("jpg", "image/jpeg")
    digest = sha256(data)
    row = db.one("SELECT * FROM images WHERE sha256 = ?", digest)
    if row:
        if read(row["path"]) is None:
            write(row["path"], data)
        return row
    rel = f"images/{digest}.{ext}"
    write(rel, data)
    db.run("INSERT OR IGNORE INTO images (sha256, path, mime, width, height, size, uploaded_by, created_at) "
           "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", digest, rel, mime, w, h, len(data), uploader, iso())
    return db.one("SELECT * FROM images WHERE sha256 = ?", digest)


def image_row(db, image_id):
    return db.one("SELECT * FROM images WHERE id = ?", image_id) if image_id else None


def image_bytes(db, image_id):
    row = image_row(db, image_id)
    if not row:
        return None, None
    return read(row["path"]), row["mime"]


def image_png(db, image_id):
    data, mime = image_bytes(db, image_id)
    if data is None or mime == "image/png":
        return data
    from PIL import Image
    buf = io.BytesIO()
    Image.open(io.BytesIO(data)).save(buf, "PNG")
    return buf.getvalue()


def image_for_ai(db, image_id, long_side=1280):
    """A data URL of the image, resized to at most `long_side` px on its long side."""
    data, mime = image_bytes(db, image_id)
    if data is None:
        return None
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    if max(im.size) > long_side:
        im.thumbnail((long_side, long_side))
        buf = io.BytesIO()
        if mime == "image/png":
            im.save(buf, "PNG", optimize=True)
        else:
            im.convert("RGB").save(buf, "JPEG", quality=85)
        data = buf.getvalue()
    return f"data:{mime};base64," + base64.b64encode(data).decode()
