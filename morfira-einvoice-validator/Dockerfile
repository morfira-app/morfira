# Morfira validation service for e-invoices — the KoSIT validator in daemon mode (Apps ADR 0316).
#
# WHAT IS INSIDE: the validator of the Coordination Office for IT Standards (Apache-2.0) and its
# XRechnung configuration (scenarios for XRechnung CII/UBL and EN 16931 CII/UBL, Apache-2.0). Both
# are pinned to version AND checksum: a different rule set is a different verdict — whoever checks
# what was validated against must be able to read it off the image, not off the day of the build.
#
# UPGRADING (e.g. XRechnung 4.0, expected 2027): change both ARGs including the checksum, run the
# counter-check `EINVOICE_VALIDATOR_URL=… pnpm --filter @morfira/backend exec vitest run e-rechnung-pruefdienst`,
# and only then roll out.
ARG VALIDATOR_VERSION=1.6.3
ARG VALIDATOR_SHA256=799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9
ARG CONFIG_TAG=v2026-08-31
ARG CONFIG_FILE=xrechnung-3.0.2-validator-configuration-2026-08-31.zip
ARG CONFIG_SHA256=2530cd107c414511c5d0462ec10f886910395abfca820db82e83d70bf01221a8

# Unpacking in a helper stage: the Java image has no `unzip`, and an `apt-get` during the build would
# fetch packages as of the day of the build. Same base as the Apps backend — no additional foreign image.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS fetch
ARG VALIDATOR_VERSION
ARG VALIDATOR_SHA256
ARG CONFIG_TAG
ARG CONFIG_FILE
ARG CONFIG_SHA256
ADD --checksum=sha256:${VALIDATOR_SHA256} \
  https://github.com/itplr-kosit/validator/releases/download/v${VALIDATOR_VERSION}/validator-${VALIDATOR_VERSION}-standalone.jar \
  /opt/kosit/validator.jar
ADD --checksum=sha256:${CONFIG_SHA256} \
  https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/download/${CONFIG_TAG}/${CONFIG_FILE} \
  /tmp/config.zip
# `ADD` from the network stores files readable by root only (0600) — but the service runs as `kosit`.
RUN mkdir -p /opt/kosit/conf && unzip -q /tmp/config.zip -d /opt/kosit/conf \
 && test -f /opt/kosit/conf/scenarios.xml && chmod -R a+rX,go-w /opt/kosit

FROM eclipse-temurin:21.0.12_8-jre-noble@sha256:7739f0ffce786528961eea6bf46d9610ee968ac6127c9b2e93494757bdecce9f
RUN useradd --no-create-home --uid 10002 kosit
COPY --from=fetch /opt/kosit /opt/kosit
USER kosit
EXPOSE 8080
# Measured in the spike (2026-10-23): ready after ≈ 12 s, ≈ 420 MB with -Xmx512m, 0.2–0.7 s per validation.
ENV JAVA_TOOL_OPTIONS="-Xmx512m -XX:+UseSerialGC"
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/server/health >/dev/null || exit 1
# -D daemon, -G without web interface (the service exists only for the Apps backend), -H on all
# interfaces of the container — it is still reachable only in the internal network `apps-net`.
CMD ["java", "-jar", "/opt/kosit/validator.jar", \
     "-s", "/opt/kosit/conf/scenarios.xml", "-r", "/opt/kosit/conf", \
     "-D", "-G", "-H", "0.0.0.0", "-P", "8080"]
