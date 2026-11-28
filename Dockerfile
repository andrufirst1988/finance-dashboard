# Finance Dashboard — PocketBase (database + API) serving the frontend in pb_public.
FROM alpine:3.20

ARG PB_VERSION=0.40.6
# Official checksum for pocketbase_${PB_VERSION}_linux_amd64.zip (from the release's checksums.txt)
ARG PB_SHA256=0e1f609158ed945f809f8a02ae012aa0427129c66ebb63c1aee76f2c0309373f

RUN apk add --no-cache ca-certificates unzip

ADD https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip /tmp/pb.zip
RUN echo "${PB_SHA256}  /tmp/pb.zip" | sha256sum -c - \
 && unzip /tmp/pb.zip pocketbase -d /pb \
 && rm /tmp/pb.zip \
 && chmod +x /pb/pocketbase

COPY pb_migrations /pb/pb_migrations
COPY pb_public /pb/pb_public
COPY docker-entrypoint.sh /pb/docker-entrypoint.sh
RUN chmod +x /pb/docker-entrypoint.sh

# Render mounts the persistent disk here, so the database survives deploys and restarts.
VOLUME /pb/pb_data

EXPOSE 8080
CMD ["/pb/docker-entrypoint.sh"]
