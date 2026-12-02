# Verifier (ADR 0015, #141) — the course's C++ toolchain: Ubuntu 24.04,
# g++ 13.3, Valgrind 3.22 (the same as the `oop-cpp` image Students use).
# The course image itself isn't buildable from this repo, so the Verifier is
# built from the same pinned base with the same packages. Every verify reports
# the image identity: the base digest plus the exact toolchain package versions
# (apt can't pin them by digest — a change shows there, and the docker test
# fails on a g++ / Valgrind version drift). Keep the versions in step with
# src/lib/graded-quizzes/verifier.ts (VERIFIER_TOOLCHAIN — verifier/verifier.test.ts).
ARG BASE=ubuntu:24.04@sha256:68ee22004a9109b44973313b02ff7b1de250f1de0f5ecb628d73f579aaff33ac
FROM ${BASE}
ARG BASE
RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ valgrind python3 tini\
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 verifier \
 && echo "${BASE} $(dpkg-query -W -f='${Package}=${Version} ' g++-13 valgrind libasan8 libubsan1)" > /srv/image-id
# The server runs as root so it can drop each process to its own uid: /verify's
# to `verifier`, each /run job slot's to a build uid and a run uid (ADR 0016).
# Compose gives it only the capabilities that takes. /var/runner/jobs is 0711:
# a job reaches its own folder, never lists the others.
RUN mkdir -p /var/runner/jobs && chmod 0755 /var/runner && chmod 0711 /var/runner/jobs
COPY server.py /srv/server.py
ENV PYTHONUNBUFFERED=1
WORKDIR /srv
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://localhost:8080/health', timeout=4)"
# tini is PID 1 and reaps every orphan: a killed step's children (a fork bomb's)
# are re-parented to PID 1, and as zombies they would still count against their
# uid's process limit — the next job in that slot couldn't fork. The server
# itself must not reap them: waitpid(-1) would take another slot's exit status.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python3", "/srv/server.py"]
