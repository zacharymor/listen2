"""One task of a split. Cloud Run starts three at once, each on its own GPU, and each finds one stem.

The bucket is mounted at SONGS_DIR. A split lives in jobs/<JOB_ID>/:
  song.wav            put there by the browser
  <stem>.json         how far this task is, or why it stopped
  <stem>.flac         the finished stem, 24-bit, at the volume it has in the song
"""

import json
import os
import re
import shutil
import tempfile
import time
import traceback
from pathlib import Path

import soundfile
import torch
from stem_fission import QUALITY, StemSeparator, load_audio

# The networks v1-Large has. "other" is what they leave of the song.
SEPARATED = ("vocals", "drums", "bass")
MAX_SECONDS = 600
REPORT_EVERY = 3  # seconds


class TooLong(ValueError):
    pass


def publish(source: Path, target: Path) -> None:
    """Copies a finished file, so that nobody finds half of one under its name. A bucket shows a file once it's closed;
    a normal disk needs the rename."""
    partial = target.with_name(f".{target.name}.{os.getpid()}")
    shutil.copyfile(source, partial)
    partial.replace(target)


def write_json(target: Path, value: dict) -> None:
    target.write_text(json.dumps(value))


def write_flac(target: Path, audio: torch.Tensor, rate: int) -> None:
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "stem.flac"
        soundfile.write(file, audio.clamp(-1, 1).T.numpy(), rate, subtype="PCM_24")
        publish(file, target)


def write_other(folder: Path, song: torch.Tensor, rate: int) -> None:
    """The task that finishes last finds all three stems and adds what is left of the song. If two finish together,
    both write the same file."""
    files = [folder / f"{stem}.flac" for stem in SEPARATED]
    if not all(file.exists() for file in files):
        return
    left = song.expand(2, -1).clone()
    for file in files:
        left -= torch.from_numpy(soundfile.read(file, dtype="float32", always_2d=True)[0].T)
    write_flac(folder / "other.flac", left, rate)


def split(folder: Path, stem: str, quality: str, weights: str | None) -> None:
    status = folder / f"{stem}.json"
    started = time.monotonic()
    write_json(status, {"done": 0})
    song, rate = load_audio(folder / "song.wav")
    if song.shape[1] > MAX_SECONDS * rate:
        raise TooLong(f"Songs can be up to {MAX_SECONDS // 60} minutes long.")

    separator = StemSeparator.from_pretrained("v1-Large", stems=[stem], quality=quality, weights_dir=weights)
    loaded = time.monotonic()
    separate_chunk, finished, reported = separator._separate_chunk, 0, loaded
    # Chunks start every 8 s / overlap, and the song is extended at both ends. Close enough for a progress bar.
    chunks = song.shape[1] / rate * separator.overlap / 8 + 2 * separator.overlap - 1

    def counted(chunk):
        nonlocal finished, reported
        result = separate_chunk(chunk)
        finished += 1
        if time.monotonic() - reported > REPORT_EVERY:
            reported = time.monotonic()
            write_json(status, {"done": round(min(0.99, finished / chunks), 3)})
        return result

    separator._separate_chunk = counted
    audio = separator.separate(song, rate)[stem]
    separated = time.monotonic()
    write_flac(folder / f"{stem}.flac", audio, rate)
    write_other(folder, song, rate)
    report = {
        "done": 1,
        "song_seconds": round(song.shape[1] / rate, 1),
        "load_seconds": round(loaded - started, 1),
        "separate_seconds": round(separated - loaded, 1),
        "save_seconds": round(time.monotonic() - separated, 1),
        "device": torch.cuda.get_device_name() if torch.cuda.is_available() else "cpu",
    }
    write_json(status, report)
    print(json.dumps({"stem": stem, "quality": quality, **report}), flush=True)


def main() -> None:
    job = os.environ.get("JOB_ID", "")
    quality = os.environ.get("QUALITY", "highest")
    if not re.fullmatch(r"[a-z0-9-]{8,64}", job) or quality not in QUALITY:
        raise SystemExit("JOB_ID or QUALITY is missing or wrong.")
    stem = SEPARATED[int(os.environ.get("CLOUD_RUN_TASK_INDEX", "0"))]
    folder = Path(os.environ.get("SONGS_DIR", "/songs")) / "jobs" / job
    if os.environ.get("REQUIRE_GPU") == "1" and not torch.cuda.is_available():
        write_json(folder / f"{stem}.json", {"error": "The GPU didn't start."})
        raise SystemExit("No GPU found.")
    try:
        split(folder, stem, quality, os.environ.get("WEIGHTS_DIR"))
    except Exception as error:
        traceback.print_exc()
        message = str(error) if isinstance(error, TooLong) else "The splitter stopped before it finished."
        write_json(folder / f"{stem}.json", {"error": message})
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
