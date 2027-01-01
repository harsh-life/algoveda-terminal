# The Linux the phone app carries: the same Node, Python and code as the PC, run there unchanged.
# Build from the repository's top folder:  docker build -f engine/Dockerfile .
FROM node:26-bookworm-slim AS node
FROM python:3.12-slim-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && apt-get update && apt-get install -y --no-install-recommends libgomp1 libatomic1 ca-certificates tzdata && rm -rf /var/lib/apt/lists/*
COPY engine/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt
WORKDIR /opt/algoveda
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src src
COPY dashboard dashboard
COPY config config
COPY research_py research_py
COPY engine engine
# nothing on the phone installs packages, reads manuals or runs the libraries' own tests
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/lib/python3.12/site-packages/pip* /usr/share/doc /usr/share/man /usr/share/locale /var/cache/apt /var/lib/apt/lists/* /root/.cache /tmp/* \
 && rm -rf /usr/local/lib/python3.12/test /usr/local/lib/python3.12/idlelib /usr/local/lib/python3.12/ensurepip \
 && find /usr/local/lib/python3.12/site-packages -type d \( -name tests -o -name __pycache__ \) -prune -exec rm -rf {} +
