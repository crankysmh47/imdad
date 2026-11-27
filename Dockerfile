FROM python:3.11-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NIDA_DB_PATH=/data/nida_grid.sqlite3

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
RUN mkdir -p /data

EXPOSE 8000
VOLUME ["/data"]

CMD ["python", "run.py", "--live", "--host", "0.0.0.0", "--port", "8000"]
