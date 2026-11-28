FROM python:3.11-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    IMDAD_DB_PATH=/data/imdad.sqlite3

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt piper-tts==1.4.1
ADD https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/ur/ur_PK/fasih/medium/ur_PK-fasih-medium.onnx /opt/imdad-tts/ur_PK-fasih-medium.onnx
ADD https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/ur/ur_PK/fasih/medium/ur_PK-fasih-medium.onnx.json /opt/imdad-tts/ur_PK-fasih-medium.onnx.json
ENV IMDAD_URDU_VOICE=/opt/imdad-tts/ur_PK-fasih-medium.onnx

ADD https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_US/lessac/low/en_US-lessac-low.onnx /opt/imdad-tts/en_US-lessac-low.onnx
ADD https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_US/lessac/low/en_US-lessac-low.onnx.json /opt/imdad-tts/en_US-lessac-low.onnx.json
ENV IMDAD_ENGLISH_VOICE=/opt/imdad-tts/en_US-lessac-low.onnx
COPY run.py location_support.py ./
COPY backend ./backend
COPY mock ./mock
COPY web ./web
RUN mkdir -p /data

EXPOSE 8000
VOLUME ["/data"]

CMD ["python", "run.py", "--live", "--host", "0.0.0.0", "--port", "8000"]
