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
 && apt-get install -y --no-install-recommends g++ valgrind python3 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 verifier \
 && echo "${BASE} $(dpkg-query -W -f='${Package}=${Version} ' g++-13 valgrind libasan8 libubsan1)" > /srv/image-id
COPY server.py /srv/server.py
ENV PYTHONUNBUFFERED=1
USER verifier
WORKDIR /home/verifier
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://localhost:8080/health', timeout=4)"
CMD ["python3", "/srv/server.py"]
