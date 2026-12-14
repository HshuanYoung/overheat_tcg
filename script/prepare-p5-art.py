"""Stage the supplied Web assets and copy their original files to the Godot project."""
import hashlib
import pathlib
import shutil
import tarfile

root = pathlib.Path(__file__).resolve().parents[1]
# Keep a ready-to-import PNG so packaging doesn't require a JPEG converter.
# Check its source directly in the archive without unpacking the old icons.
avatar = root / "client/godot/truth.png"
if hashlib.sha256(avatar.read_bytes()).hexdigest() != "97fb8798c43fc1a5f4e94c696901abcb559ffbaa6ccdd4ce029326bd307ec4c8":
    raise ValueError("Expected the bundled Saint Truth application icon")
site_images = {
    "assets/icons/login_bg.jpg": "site/login.jpg",
    "assets/cardpack/basic.JPG": "site/basic.jpg",
    "assets/cardpack/prize.JPG": "site/prize.jpg",
    **{f"assets/card_bg/card_bg_{i}.jpg": f"site/back_{i}.jpg" for i in range(1, 5)},
    **{f"assets/fav_card/fav_card{v}.jpg": f"site/fav_card{v}.jpg" for v in ("", "_1", "_2", "_3", "_4", "_5")},
}
for name in ("pics", "assets"):
    archive = root / (name + ".tar.gz")
    if not archive.exists():
        continue
    with tarfile.open(archive, encoding="utf-8") as source:
        for entry in source:
            if name == "assets" and entry.isfile() and entry.name == "assets/icons/myself.JPG":
                with source.extractfile(entry) as original:
                    if hashlib.sha256(original.read()).hexdigest() != "b3deb683833d613ac5dd216a1aed68f279f32604819fdb7fb4fae3cd4695ed49":
                        raise ValueError("Avatar source changed. Check client/godot/truth.png before packaging.")
                continue
            # Skip legacy icons and backups included in the original archive.
            if name == "assets" and entry.name not in site_images and not entry.name.startswith("assets/card_bg/"):
                continue
            if not entry.isfile() or pathlib.Path(entry.name).suffix.lower() not in (
                ".png", ".jpg", ".webp", ".jpeg", ".svg", ".gif", ".ogg", ".mp3", ".wav", ".webm", ".ttf", ".woff2"
            ):
                continue
            path = (root / entry.name).resolve()
            if not path.is_relative_to(root / name) or path.exists():
                continue
            path.parent.mkdir(exist_ok=True, parents=True)
            with source.extractfile(entry) as src, path.open("xb") as dst:
                shutil.copyfileobj(src, dst)

art = root / "client/godot/art"
for path, dest in {
    "pics/ohr/柯莉尔.png": "OHR/101100096.png",
    "pics/ohr/赛利亚.png": "OHR/102050090.png",
    "pics/ohr/真理.png": "OHR/105110115.png",
    "pics/ohr/丝梅特.png": "OHR/101140098.png",
    "pics/ohr/萨拉拉.png": "OHR/103000082.png",
    "pics/ohr/风花.png": "OHR/104010124.png",
    **site_images,
}.items():
    target = art / dest
    target.parent.mkdir(exist_ok=True, parents=True)
    if not target.exists() or (root / path).read_bytes() != target.read_bytes():
        shutil.copyfile(root / path, target)
for cue in (root / "public" / "sfx").iterdir():
    if cue.suffix not in (".png", ".wav", ".ogv"):
        continue
    target = art / "sfx" / cue.name
    target.parent.mkdir(exist_ok=True, parents=True)
    if not target.exists() or cue.read_bytes() != target.read_bytes():
        shutil.copyfile(cue, target)
print("Web, OHR and duel assets ready")
