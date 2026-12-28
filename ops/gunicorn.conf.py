"""Gunicorn settings for `gunicorn -c ops/gunicorn.conf.py production:application`.

Defaults suit a small single host behind a TLS proxy. Override on the
deploy host with environment variables rather than editing this file.
"""

import os

# Loopback only: the TLS proxy is the single public edge.
bind = os.environ.get("HAKTWO_BIND", "127.0.0.1:8790")

# Each worker holds the catalog in memory and rereads it within a minute of
# a refresh, so a refresh needs no reload. Threads absorb slow clients.
workers = int(os.environ.get("HAKTWO_WORKERS", "4"))
worker_class = "gthread"
threads = int(os.environ.get("HAKTWO_THREADS", "4"))

timeout = 30
graceful_timeout = 30
keepalive = 5
max_requests = 20_000
max_requests_jitter = 2_000

preload_app = True

# The proxy terminates TLS and owns the public hostname.
secure_scheme_headers = {"X-FORWARDED-PROTO": "https"}
forwarded_allow_ips = os.environ.get("HAKTWO_PROXY_IPS", "127.0.0.1")

accesslog = "-"
errorlog = "-"
access_log_format = '%(h)s "%(r)s" %(s)s %(b)s %(L)ss'


def post_worker_init(worker):
    worker.log.info("worker booted pid=%s", worker.pid)
