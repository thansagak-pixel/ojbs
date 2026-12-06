FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=8000

WORKDIR /srv/ojbs

# Only what the app actually needs: the server, the front end, and the licence.
COPY server.py ./
COPY app ./app
COPY LICENSE README.md ./

# Run unprivileged. Nothing here writes to disk, so no writable paths are needed.
RUN useradd --create-home --shell /usr/sbin/nologin ojbs \
    && chown -R ojbs:ojbs /srv/ojbs
USER ojbs

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=4s --start-period=5s --retries=3 \
    CMD python -c "import os,urllib.request;urllib.request.urlopen('http://127.0.0.1:'+os.environ.get('PORT','8000')+'/api/health',timeout=3)"

CMD ["python", "server.py"]
