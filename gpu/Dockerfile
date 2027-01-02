FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl git && rm -rf /var/lib/apt/lists/*

# The model's code, pinned to the version this was written against.
RUN pip install --no-cache-dir torch==2.11.0 torchaudio==2.11.0 soundfile numpy \
    && pip install --no-cache-dir git+https://github.com/facebookresearch/stem-fission@5f4ab8b5a12427bba01634497e80f1692f2d6693

# The weights are part of the image, so a split never waits for a download. The model's loader checks each
# file against the hash in its name.
RUN mkdir /weights && cd /weights && for file in encoder-8045edcd vocals-9b7b98a7 drums-d6cba0a7 bass-ebeedc44; do \
      curl -fsSLO --retry 5 "https://huggingface.co/facebook/stem-fission/resolve/42d524af9997186360cc6a5dcc227c6100ac178a/stem-fission-v1-Large-$file.pt" || exit 1; \
    done

ENV WEIGHTS_DIR=/weights SONGS_DIR=/songs REQUIRE_GPU=1 PYTHONUNBUFFERED=1
COPY main.py /app/main.py
CMD ["python", "/app/main.py"]
